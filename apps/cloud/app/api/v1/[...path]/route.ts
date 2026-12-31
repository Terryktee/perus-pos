import type { NextRequest } from 'next/server'
import { forward } from '@/lib/server'

type Context = { params: Promise<{ path: string[] }> }
const handler = async (req: NextRequest, { params }: Context) => forward(req, (await params).path)

export { handler as GET, handler as POST, handler as PUT, handler as PATCH, handler as DELETE }
