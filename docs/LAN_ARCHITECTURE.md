# Branch network

Tills in one branch share orders, kitchen tickets, tables, sales and stock over the local network, also without internet.
One till is the **host** (the screens say *main till*), chosen in Perus Cloud under *Locations*. No separate server is needed.

```mermaid
flowchart LR
  T1[Till 1] <-->|HTTP 47811| H[Host till]
  T2[Kitchen screen] <-->|HTTP 47811| H
  T3[Till 3] <-->|HTTP 47811| H
  T1 -. "UDP 47810: where is the host?" .-> H
  H <--> C[Perus Cloud]
  T1 <--> C
  T3 <--> C
```

- The host keeps a log of what happened for 7 days. Other tills send their news and ask for what is new; the request stays
  open until there is some, so news arrives almost at once.
- Every till also syncs with the cloud by itself. News that arrives both ways counts once.
- Without the host each till carries on alone, and its news waits until the host is back.
- Two people can change the same order while cut off. The copies merge to the same result in any order: each item, ticket and
  detail keeps its latest change, and *paid* always wins. While the host can be reached, it lets only one till take payment
  for an order at a time.

## Protection

Only tills of the branch receive the branch key, from Perus Cloud. Messages are encrypted and authenticated with AES-256-GCM,
using keys derived from it. Each message carries a number that must rise within a session, so a recorded one cannot be
replayed. Revoking a till makes a new key at once, so the revoked till cannot read the network any more. The others get the
new key at their next sync.

## Setting it up

1. Connect the tills to the same network. Give the host a fixed address in the router if you can.
2. In Perus Cloud, open *Locations*, then *Choose the host*.
3. On the host, allow *Perus POS* in the Windows firewall for **private** networks: TCP 47811 and UDP 47810.

The till's own port 47800 answers only to its own computer.

## Troubleshooting

| What you see | What to do |
|---|---|
| "The branch network is down", "Main till not reachable" | Is the host switched on? Is its network set to *private* in Windows? Is the firewall open? |
| Works over cable, not over Wi-Fi | The access point separates its guests (*client isolation*). Turn that off |
| Tills in two address ranges | Discovery does not cross routers. Set `PERUS_LAN_SEARCH` on the tills to the host's address |

## Tested

One host and other tills on one computer, over real sockets, with the internet cut. **Not tested** between separate
computers, through real switches, Wi-Fi and firewalls.
