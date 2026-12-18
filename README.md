# LendLoop

Borrow what you need. Lend what you don't.

Neighbours list tools, ask to borrow them, and get an email when something changes or is overdue.

Next.js (App Router), Clerk, Convex, n8n, TypeScript.

## Run it locally

You need Node 24, Docker and a free [Clerk](https://clerk.com) app. No Convex account is needed: Convex can run on your machine.

**1. Clerk**

- In the Clerk dashboard, under Users > User & authentication, turn off phone and username for both sign-up and sign-in. LendLoop uses neither.
- In the Clerk dashboard, activate the [Convex integration](https://dashboard.clerk.com/apps/setup/convex).
- Open Configure > Sessions > Customize session token. Add these two next to `aud`, then save:

  ```json
  {
    "email": "{{user.primary_email_address}}",
    "given_name": "{{user.first_name}}"
  }
  ```

- Keep the Frontend API URL from the integration page for step 2.

**2. App and database**

```bash
npm install
cp .env.example .env.local    # then paste in your two Clerk keys
npx convex dev                # leave it running
```

Convex stops at a missing variable. In a second terminal:

```bash
npx convex env set CLERK_JWT_ISSUER_DOMAIN https://your-app.clerk.accounts.dev
npm run setup    # makes the shared secrets and gives Convex its copy
npm run n8n      # starts n8n and a local mail inbox
npm run dev
```

| What | Where |
| --- | --- |
| App | http://localhost:3000 |
| Sent emails (Mailpit) | http://localhost:8025 |
| n8n editor | http://localhost:5678 |

`npm run n8n` loads the credentials and workflows and switches them on. You don't need to open n8n, but if you do, it first asks you to make a local account.

**3. Demo data**

Sign in once, then:

```bash
npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'
npx convex run seed:demo '{"email":"you@example.com"}'
```

This gives you neighbours, tools, and a ladder you should have returned 3 days ago. To get the reminder now instead of at 09:00 UTC, open "LendLoop: overdue reminders" in n8n and run it.

### Environment variables

| Name | Where it lives | What it's for |
| --- | --- | --- |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | `.env.local` | Clerk |
| `NEXT_PUBLIC_CONVEX_URL` | `.env.local`, written by Convex | Database address |
| `CLERK_JWT_ISSUER_DOMAIN` | Convex | Whose sign-in tokens to trust |
| `CONVEX_TO_N8N_SECRET` | Convex and n8n | Signs calls to n8n |
| `N8N_TO_CONVEX_SECRET` | Convex and n8n | Signs calls to Convex |
| `N8N_WEBHOOK_URL` | Convex | Where to reach n8n |
| `N8N_ENCRYPTION_KEY` | n8n | Encrypts n8n's stored credentials |
| `CONVEX_SITE_URL` | Optional, for `npm run n8n` | Set it if Convex isn't on port 3211 |

`npm run setup` writes the generated ones to `.env.automation`, which git ignores.

### Commands

| Command | What it does |
| --- | --- |
| `npm test` | Access, loan and automation rules, run against the real Convex functions |
| `npm run typecheck`, `npm run lint` | Static checks |
| `npm run n8n:stop` | Stops n8n and the inbox |
| `npm run n8n:export` | Saves workflows edited in n8n back to `n8n/workflows` |

## How it fits together

```mermaid
flowchart LR
  B[Browser] -- Clerk token --> C[(Convex)]
  C -- "signed: message ID" --> N[n8n]
  N -- "signed: claim, result, incident" --> C
  N -- email --> P[Neighbour]
```

- `convex/` holds every rule. `lib/access.ts` answers "may this person do this?", and `lib/loanStatus.ts` is the only place a loan changes status.
- `src/` only shows what Convex returns.
- A loan counts as started only once the tool is really there. If the person before is late, the next borrower isn't chased for it and can still cancel.
- `n8n/workflows/` has five workflows: request notification, overdue reminders, the error handler, and two small shared ones (make a signed call, send one message).

### What happens when a loan changes

1. The loan and a row in `notifications` are saved in one transaction, so a change can't be saved without its message.
2. Convex sends n8n the message ID. If n8n is down, it tries 5 times, waiting longer each time.
3. n8n checks the signature, then **claims** the message. Only one run can hold a claim, so a repeated call sends nothing.
4. If the loan has changed again by then, the older message is skipped. Nobody reads "approved" after a "declined".
5. n8n sends the email and **reports** the result. The loan then shows "Reminder sent 2 days ago".

Overdue reminders use the same claim and report steps, with one message per loan per day.

### When something fails

| What breaks | What happens |
| --- | --- |
| n8n is down | Convex retries, then marks the message as failed |
| Convex can't be reached | n8n retries 4 times, then runs the error handler |
| The mail server refuses | n8n tries 3 times, then marks the message as failed and runs the error handler |
| One reminder out of many fails | The others still go out, and the run is reported as failed |
| n8n dies halfway through | A Convex job marks the message as failed after 15 minutes |

Failures appear on the admin page with a "Send again" button. Failed reminders are also tried again on the next daily run.

One choice to know about: if n8n dies after sending but before reporting, the message shows as "not confirmed" although it was sent. Email can't promise exactly one delivery, so a person decides whether to send it again. For the same reason, a mail server that accepts a message but answers too late can cause a rare double email.

## Security

- **Rules live in Convex.** Each function works out who is calling from the verified Clerk token. No function accepts a user ID as proof of who you are. Hidden buttons are only for comfort.
- **The first admin is set from the command line.** Nothing in the app can give someone the admin role.
- **Calls are signed both ways** with HMAC-SHA256 over the time and the exact body. Calls older than 5 minutes are refused. Calls to Convex also sign the method and path, so a signature for one endpoint doesn't work on another.
- **Each direction has its own secret**, so a leak on one side can't be used to fake the other.
- **Secrets stay out of the repo.** n8n keeps them as encrypted credentials. The workflow files only have credential names.
- n8n and the mail inbox only accept connections from your own computer.

## Data minimisation

- Visitors get tool names and categories. Owners, descriptions and IDs never leave the server.
- Sign-up asks for an email and a password only. If the sign-in brings no first name, LendLoop asks for one once and stores nothing else.
- Signed-in neighbours see first names only. Two people see each other's email only while their loan is approved.
- The webhook carries one ID. n8n gets the address, first names, tool and dates only when it claims a message, so a replayed or misdirected call reveals nothing.
- The overdue list is loan IDs and dates. No names or addresses.
- n8n doesn't save successful runs. Failed ones are deleted after 3 days. Error reports have email addresses removed.

## What I'd change for production

- **Hosting:** Convex Cloud, Vercel and production Clerk keys. n8n behind HTTPS with Postgres instead of SQLite, its editor behind single sign-on, and only the webhook path public.
- **Email:** a real provider with a verified domain, and its message ID used to prevent repeats. That closes the one gap described above.
- **Secrets:** a secrets manager, and support for two valid secrets at a time so they can be changed without downtime.
- **Alerts:** send failures to the on-call channel, not just the admin page.
- **Scale:** search, and paging on the public page. Signed-in lists already load in pages, and each person can have 10 open requests and make 20 a day.
- **Privacy:** delete old loans and messages on a schedule, and remove a person's data when their Clerk account is deleted.
- **Time zones:** dates are in UTC. Store a time zone per neighbourhood so "overdue" matches the local day.
- **Tests:** add browser tests that sign in through Clerk, and run everything in CI.
