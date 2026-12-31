/**
 * SIMULATOR of ZIMRA's Fiscal Device Gateway, for automated tests only. It follows the published v7.2 rules that
 * matter to the till, over real mutual TLS. Passing against it is not evidence of ZIMRA's acceptance.
 */
import { createHash, createPublicKey, randomBytes, sign, verify, X509Certificate } from 'node:crypto'
import { createServer } from 'node:https'
import { bits, ECDSA_SHA256, name, newKey, oid, pem, seq, tlv } from '../src/der.ts'
import { dayString, receiptString } from '../src/fdms.ts'

const int = (b: Buffer) => tlv(0x02, b[0]! & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b)
const time = (d: Date) => tlv(0x18, `${d.toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z`)
function certificate(subject: Buffer, spki: Buffer, issuer: Buffer, issuerKey: string, ca: boolean) {
  const ext = [seq(oid('2.5.29.19'), tlv(0x01, Buffer.from([255])), tlv(0x04, ca ? seq(tlv(0x01, Buffer.from([255]))) : seq()))]
  if (!ca) ext.push(seq(oid('2.5.29.17'), tlv(0x04, seq(tlv(0x87, Buffer.from([127, 0, 0, 1]))))))
  const now = Date.now()
  const tbs = seq(tlv(0xa0, int(Buffer.from([2]))), int(Buffer.concat([Buffer.from([1]), randomBytes(8)])), ECDSA_SHA256, issuer,
    seq(time(new Date(now - 86_400_000)), time(new Date(now + 300 * 86_400_000))), subject, spki, tlv(0xa3, seq(...ext)))
  return pem('CERTIFICATE', seq(tbs, ECDSA_SHA256, bits(sign('sha256', tbs, issuerKey))))
}
const spkiOf = (key: string) => createPublicKey(key).export({ type: 'spki', format: 'der' }) as Buffer

/** The parts of a DER sequence */
function parts(der: Buffer): Buffer[] {
  const out: Buffer[] = []
  const head = (b: Buffer, at: number) => (b[at + 1]! < 128 ? [2, b[at + 1]!] : [2 + (b[at + 1]! & 127), b.readUIntBE(at + 2, b[at + 1]! & 127)]) as [number, number]
  const [start] = head(der, 0)
  for (let at = start; at < der.length; ) {
    const [h, n] = head(der, at)
    out.push(der.subarray(at, at + h + n))
    at += h + n
  }
  return out
}

export async function startFdms(deviceId: number, activationKey: string) {
  const caKey = newKey()
  const caName = name({ CN: 'SIMULATOR CA - NOT ZIMRA' })
  const ca = certificate(caName, spkiOf(caKey), caName, caKey, true)
  const key = newKey()
  const cert = certificate(name({ CN: '127.0.0.1' }), spkiOf(key), caName, caKey, false)
  const s = {
    url: '', ca, down: false, loseAnswers: 0, deviceCert: '', status: 'FiscalDayClosed', dayNo: 0, opened: '', receipts: [] as any[], closed: [] as any[], requests: [] as string[], subject: '',
    stop: () => server.close(),
  }
  const problem = (errorCode: string, detail: string, status = 422) => ({ status, body: { errorCode, detail } })
  const handle = (path: string, body: any, client?: string): { status: number; body: any } => {
    const action = path.split('/').at(-1)
    if (action === 'RegisterDevice') {
      if (body.activationKey !== activationKey) return problem('DEV02', 'Activation key is incorrect')
      const der = Buffer.from(body.certificateRequest.replace(/-----.*?-----|\s/g, ''), 'base64')
      const [info, , sig] = parts(der) as [Buffer, Buffer, Buffer]
      const [, subject, spki] = parts(info) as [Buffer, Buffer, Buffer]
      const pub = createPublicKey({ key: spki, type: 'spki', format: 'der' })
      if (!verify('sha256', info, pub, parts(Buffer.concat([Buffer.from([0x30, 0]), sig]))[0]!.subarray(sig[1]! < 128 ? 3 : 4))) return problem('DEV03', 'Certificate request is invalid')
      s.deviceCert = certificate(subject, spki, caName, caKey, false)
      s.subject = new X509Certificate(s.deviceCert).subject
      return { status: 200, body: { operationID: 'sim', certificate: s.deviceCert } }
    }
    if (!client || client !== new X509Certificate(s.deviceCert).fingerprint256) return problem('AUTH', 'Client certificate required', 401)
    const signedOk = (text: string, d: any) => createHash('sha256').update(text).digest('base64') === d.hash && verify('sha256', Buffer.from(text), new X509Certificate(s.deviceCert).publicKey, Buffer.from(d.signature, 'base64'))
    switch (action) {
      case 'GetConfig':
        return { status: 200, body: {
          taxPayerName: 'Kopje Foods (Pvt) Ltd', taxPayerTIN: '1234567890', vatNumber: '123456789', deviceSerialNo: 'SIM-1', deviceBranchName: 'Main',
          deviceBranchAddress: { houseNo: '1', street: 'Simulator Road', city: 'Harare' }, deviceOperatingMode: 'Online', taxPayerDayMaxHrs: 24, taxpayerDayEndNotificationHrs: 2,
          applicableTaxes: [{ taxID: 1, taxName: 'Exempt', validFrom: '2020-01-01' }, { taxID: 3, taxPercent: 15, taxName: 'Standard', validFrom: '2020-01-01' }],
          certificateValidTill: '2099-01-01', qrUrl: 'https://simulator.invalid',
        } }
      case 'GetStatus':
        return { status: 200, body: { fiscalDayStatus: s.status, lastFiscalDayNo: s.dayNo, lastReceiptGlobalNo: s.receipts.at(-1)?.receiptGlobalNo ?? 0 } }
      case 'OpenDay':
        if (s.status !== 'FiscalDayClosed') return problem('FISC01', 'Fiscal day is not closed')
        Object.assign(s, { status: 'FiscalDayOpened', dayNo: body.fiscalDayNo, opened: body.fiscalDayOpened })
        return { status: 200, body: { fiscalDayNo: body.fiscalDayNo } }
      case 'SubmitReceipt': {
        const r = body.receipt
        if (s.status !== 'FiscalDayOpened') return problem('RCPT01', 'No fiscal day is open')
        const again = s.receipts.find((x) => x.receiptGlobalNo === r.receiptGlobalNo)
        if (again) return { status: 200, body: { receiptID: again.id, serverDate: '', receiptServerSignature: {} } }
        const today = s.receipts.filter((x) => x.day === s.dayNo)
        const bad: string[] = []
        const sum = (rows: any[], k: string) => Math.round(rows.reduce((a, x) => a + x[k], 0) * 100)
        const total = Math.round(r.receiptTotal * 100)
        if (r.receiptCounter !== today.length + 1) bad.push('RCPT011')
        if (r.receiptGlobalNo !== (s.receipts.at(-1)?.receiptGlobalNo ?? 0) + 1) bad.push('RCPT012')
        if (s.receipts.some((x) => x.invoiceNo === r.invoiceNo)) bad.push('RCPT013')
        if (r.receiptDate <= (today.at(-1)?.receiptDate ?? s.opened)) bad.push('RCPT030')
        if (sum(r.receiptLines, 'receiptLineTotal') !== total) bad.push('RCPT019')
        if (sum(r.receiptTaxes, 'salesAmountWithTax') !== total) bad.push('RCPT037')
        if (sum(r.receiptPayments, 'paymentAmount') !== total) bad.push('RCPT039')
        if (r.receiptLines.some((l: any) => Math.abs(l.receiptLinePrice * l.receiptLineQuantity - l.receiptLineTotal) > 0.0051 || l.receiptLineQuantity <= 0)) bad.push('RCPT024')
        if (r.receiptType === 'CreditNote' && (!r.receiptNotes || !s.receipts.some((x) => x.receiptGlobalNo === r.creditDebitNote?.receiptGlobalNo))) bad.push('RCPT032')
        if (!signedOk(receiptString(deviceId, r, today.at(-1)?.receiptDeviceSignature.hash), r.receiptDeviceSignature)) bad.push('RCPT020')
        const id = 9000 + s.receipts.length
        s.receipts.push({ ...r, id, day: s.dayNo, bad })
        return { status: 200, body: { receiptID: id, serverDate: '', receiptServerSignature: {}, validationErrors: bad.map((c) => ({ validationErrorCode: c, validationErrorColor: 'Red' })) } }
      }
      case 'CloseDay': {
        const today = s.receipts.filter((x) => x.day === s.dayNo)
        const ok = body.receiptCounter === today.length && signedOk(dayString(deviceId, body.fiscalDayNo, s.opened.slice(0, 10), body.fiscalDayCounters), body.fiscalDayDeviceSignature) && !today.some((x) => x.bad.length)
        s.status = ok ? 'FiscalDayClosed' : 'FiscalDayCloseFailed'
        if (ok) s.closed.push(body)
        return { status: 200, body: { operationID: 'sim' } }
      }
      case 'Ping':
        return { status: 200, body: { operationID: 'sim', reportingFrequency: 5 } }
    }
    return problem('NONE', 'Unknown', 404)
  }
  const server = createServer({ key, cert, ca, requestCert: true, rejectUnauthorized: false }, (req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      if (s.down) return void req.socket.destroy()
      s.requests.push(req.url!)
      const socket = req.socket as import('node:tls').TLSSocket
      const client = socket.authorized ? socket.getPeerCertificate().fingerprint256 : undefined
      const r = handle(req.url!, JSON.parse(Buffer.concat(chunks).toString() || '{}'), client)
      if (s.loseAnswers > 0) return void (s.loseAnswers--, req.socket.destroy())
      res.writeHead(r.status, { 'content-type': 'application/json' }).end(JSON.stringify(r.body))
    })
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  s.url = `https://127.0.0.1:${(server.address() as any).port}`
  return s
}
