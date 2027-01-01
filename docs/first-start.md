# First start

[Italiano](primo-avvio.md) · [Back to the README](../README.md)

From a freshly downloaded app to the first contract. Wattly shows the same steps in **Getting started** (on *Today* and in the user menu at the top right),
with exactly what is missing. Once the first is done, *Today* keeps one row with the next step: *Show the steps* opens them all. Nothing is locked: the order is a suggestion.
Once completed, or hidden with *Hide*, the steps leave *Today* on every PC; the user menu still opens them.

## 1. Start

1. Install Wattly, or download the source and open `avvia_app.bat`, as explained in the [README](../README.md).
2. On the same PC, in the Wattly window (installed version) or at `http://localhost:3000` in a browser (ZIP or source), choose the administrator's password (user `admin`): you are signed in at once. Other PCs cannot do it.
3. Create the first agent, or choose *I work alone*. The rest can wait.

## 2. Administrator: set up Wattly

| Step | Where | Done when |
|---|---|---|
| First agent | Settings → Users → New user | There is an active agent, or you chose *I work alone* |
| Company name | Settings → Company | The company name for contract proposals is filled in |
| Suppliers | Suppliers and agencies → Suppliers → *Official list* or *New supplier* | There is at least one supplier |
| Agencies and mandates (optional) | Suppliers and agencies → Agencies or Mandates | An agency has its suppliers, or there is a direct mandate |
| The agency's module (optional) | Settings → Modules | A module is turned on |
| Portal (optional, only with a module turned on that reads it) | Suppliers and agencies → Agencies | The portal is linked to an agency |
| Backups (optional) | Settings → Data → Backups and restore | A folder is chosen, better on another disk. Until then backups are saved next to the data |

The app starts with no suppliers, agencies or portals. Add suppliers in *Suppliers and agencies → Suppliers*, or while entering an agency or a mandate: the name is enough. The dedicated *Official list* tab shows all electricity and gas sellers published by ARERA (paginated at `50 / 100 / 200`), imports them singly or in bulk with VAT number, legal name, website and eligibility, and offers an optional scheduled refresh (`Off` by default). *Download active offers* adds, only when you press it, how many electricity, gas and dual offers each seller has today, from the Portale Offerte open data. Each supplier can stay active or be marked *Not traded* (hidden from sales pickers while keeping its history). A supplier you already have is recognised by its VAT number; when only the name matches, Wattly asks you to confirm. Agencies are only for those who work through one.
A [module](../README.md#modules) that is turned on adds its own suppliers: delete the ones you do not need, they do not come back.
A portal comes only from a module that is turned on and reads it. The website of an agency goes in its record, under *Website*.

Once the agent is created, Wattly shows **what to hand over**: address, username and temporary password. The password cannot be seen again; generate a new one if needed.
From another PC the address is `http://<SERVER-IP>:3000`. *Getting started* then shows where each agent is.

Users who can see all clients (Administrator, Backoffice) start from their own data only: to see the agents' data, pick a name, or **All agents**, from the selector at the top.

## 3. Agent: get to the first contract

At first sign-in the agent chooses a password, then finds these steps.

| Step | Where | Done when |
|---|---|---|
| My details | Settings → Profile | Tax profile with the details it requires, name, valid tax code or VAT number, mobile and email are there |
| My mandate | Suppliers and agencies → Mandates | It is active, within its dates and has at least one supplier |
| Portal access (if any) | Portals → Portal sign-ins | The account is connected |
| First client | Clients → New client, From bill, PDF form or Import (Excel template, CSV) | Name, tax code or VAT number and a contact, with no wrong codes |
| First supply | Client record → Supplies | Valid POD or PDR and a full address |
| First contract | New → Contract, or Client record → Contracts | It is linked to the mandate and the supply |

The agent code can be added later: Wattly reminds you, but the step stays done.

New agents fill in role type, first name, last name, tax code and, for companies, the company name in *Settings → Profile* before creating new contracts or PDAs; the rest of the tax profile and the way of working can follow, and a warning lists what is missing (Wattly checks only the format of the fields and does not replace your accountant). Existing users upgrading from an earlier version get 30 days for the blocking details; edits to existing contracts and the data collection form stay available, and the Administrator can grant an override.

## Addresses

While you type a street, addresses already in Wattly are suggested. **Search** (or Enter) asks OpenStreetMap: picking a result fills in street, number, postcode,
town and province. If the address is not found, type it by hand.
