# Valhalla Fest

Official site of Valhalla Fest, with ticket sales over WhatsApp and QR tickets for the door.
Built with Astro (static pages) and a Cloudflare Worker with D1, all on Cloudflare's free plan.

## How tickets work

1. **Buyer** opens the home section **Próxima fecha** (`/#fechas`; old `/comprar/<fiesta>` links redirect
   there), enters their full name and the number of tickets, and taps **Pedir N por WhatsApp**. WhatsApp
   opens with the order, the price and the total (every ticket at the current stage price).
2. **Staff** sends the bank alias, checks the transfer, then opens `/admin`, types the name and quantity
   and taps **Generar entradas**. One PNG per ticket is created (QR + name + "Entrada 1 de 4").
   **Enviar por WhatsApp** opens the phone's share sheet (on computers, the PNGs are downloaded).
3. **Door** opens `/puerta` on any phone and scans. Green = let in; red = already used, voided or fake;
   orange = ticket for another fiesta. Each ticket works once.

`/admin` shows tickets sold against capacity (it warns, never blocks), entries, revenue, the current price
stage and a searchable list with who sold each ticket and when it entered. Tickets can be re-sent, checked in
by hand (unreadable QR: check the ID) or voided.

### Owner tools in `/admin`

- **Precios y venta**: edit each price stage (name, price, and "Hasta", the total tickets sold at which it ends),
  add or remove stages, mark a stage **Agotada** to end it now, pause online sales, and show the real number of
  tickets sold on the home purchase section from a minimum you choose. **Mostrar cuántas quedan** shows a red
  "Quedan N a este precio" badge (stages with a limit only) and **Mostrar precio de la próxima tanda** shows the
  next price; both are only sent to the public page when turned on. The last stage is the final price and cannot be
  closed. Every change is saved with who made it (**Historial**). If two people edit at once, the second save is
  refused so nobody overwrites the other. Tickets already sold keep their price. The purchase page picks up changes
  within a minute.
- Pausing only stops new WhatsApp requests from the home purchase section; staff can still issue tickets for transfers
  already confirmed.
- **Flyer**: **Cambiar flyer** takes a photo from the phone, shrinks it to story size (1080×1920 JPEG), shows a
  preview and saves it; the home section shows it within a minute. Story format (9:16) fits the frame exactly; other
  shapes get their edges cropped, and the panel warns about it. **Volver al original** goes back to the flyer in
  `src/data/fiestas.ts`. Uploads are JPEG, PNG or WebP up to 2 MB and appear in **Historial**.
- **Ventas por día**: tickets sold per day (Argentina time) and **Descargar lista (CSV)** with every ticket, its
  seller and its state, ready for Excel or Google Sheets.

### Security

- QR codes carry a signed token (`VH1.<id>.<HMAC>`): they cannot be forged or guessed.
- Each ticket is marked as used in one atomic database update, so two phones cannot let the same QR in.
- Staff share one password; each person types their name, which is recorded on every sale and scan.
  Sessions last 16 hours; changing `ADMIN_PASSWORD` logs everyone out (tickets stay valid).
  After 10 failed logins an IP is blocked for 15 minutes.
- Stats and door scans read one counter row per fiesta (kept by database triggers), so thousands of
  scans stay well inside the D1 free plan.

## One-time Cloudflare setup

Run these once from the project folder (they ask you to log in to Cloudflare):

```sh
npx wrangler login
npx wrangler d1 create valhalla-tickets
```

Copy the `database_id` it prints into `wrangler.jsonc` (replace the zeros), then:

```sh
npm run db:migrate                         # creates the tables in the real database
npx wrangler r2 bucket create valhalla-flyers   # storage for flyers uploaded from /admin
npx wrangler secret put ADMIN_PASSWORD     # the staff password (10+ characters)
npx wrangler secret put TOKEN_SECRET       # 32+ random characters; never change it after selling
```

To generate a `TOKEN_SECRET`: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.

> Changing `TOKEN_SECRET` invalidates every ticket already sent. Keep a copy somewhere safe.

Fiestas and capacity are set in `src/data/fiestas.ts`. Its price stages are the starting point; once someone saves
them from `/admin`, the saved ones are used. After pulling new migrations, run `npm run db:migrate` again before
deploying. The WhatsApp number that receives orders is
`whatsappGeneral` in `src/data/site.ts`.

## Commands

| Command | Action |
| :-- | :-- |
| `npm run dev` | Astro dev server (pages only, no API) |
| `npm run dev:worker` | Build and run the full site + API locally with a local D1 (needs `.dev.vars`) |
| `npm run db:migrate:local` | Create the tables in the local D1 |
| `npm test` | Unit and API tests (API tests run against a local D1) |
| `npm run typecheck` | Type-check the Worker |
| `npm run build` | Build the static site to `./dist/` |

Local secrets go in `.dev.vars` (git-ignored):

```
ADMIN_PASSWORD=some-local-password
TOKEN_SECRET=at-least-32-random-characters-here
```
