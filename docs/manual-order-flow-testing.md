# Manual testing: order flow and personalization

This checklist is for `agents/audit-refactor-order-flow`, commit `3ab3cd1` and
later changes on that branch. Record the commit and environment when reporting
results. The expected results below are checks to perform, not a claim that
every case has passed manually.

## Database and safety

Use a **dedicated, freshly seeded local Supabase database**. A completely empty
database lacks the schema, catalog and prices needed by the app. A database
left over from automated tests may contain orders, accounts and changed
fixtures, making results harder to interpret.

On a new laptop, starting the local stack applies the migrations and seed:
box types, prices, options, settings, delivery cycles and a test promo. It does
not copy production customers or orders. Create your own invented customer
accounts for manual testing. A staff account must be set up separately if you
want to test staff flows.

**Never point this checklist at a hosted database or real service accounts.**
`pnpm dev` does not use the outbound protections of the Playwright harness:
even with a local database, browser or server requests may reach external
services. Do not use real Brevo or Speedy credentials; block external traffic
or use separately approved test integrations. Only use invented names, email
addresses and delivery details.

From the branch worktree, with Docker running and dependencies installed:

```powershell
pnpm db:start
pnpm dev
```

Configure the app's local Supabase URL and keys before starting the app; see
the end-to-end section of [README](../README.md) for the local stack. The app
normally runs at `http://localhost:3000`; local Supabase Studio is at
`http://127.0.0.1:54323` and Mailpit at `http://127.0.0.1:54324` with the
default configuration. Use the actual configured ports if different. The local
Auth site URL and redirect allow-list must also permit the app URL before
testing email confirmation.

`pnpm db:reset` erases the selected local database and reapplies migrations and
seed; `pnpm test` also resets it and then adds test accounts and other data.
Only reset a dedicated stack after confirming its project and ports. Never run
either against a shared stack whose data must be retained. Do not share keys,
tokens or captured authentication links in bug reports.

Supabase Auth registration emails can be inspected in local Mailpit. The
checkout's inline one-time-code email uses Brevo instead; Mailpit does not
replace it. Without a safe Brevo test setup or a mock, mark that path blocked.
Similarly, mark real Speedy widget cases blocked unless a safe test setup is
available. Automated tests simulate these integrations.

## How to record results

For each case, record **Pass / Fail / Blocked / Not run**, browser and viewport,
steps, expected and actual results, and a screenshot where helpful. Record
invented order numbers only, not tokens or credentials. Start unrelated cases in
a fresh private window or clear the app's local session state; checkout state
can persist between pages. Use separate browser sessions for different users.

When checking persistence, use the app's account or admin pages where
available, or read the local records in Studio. Compare the review with the
saved `orders` shipping snapshot or `subscriptions` and its saved address.
Do not modify real data. A successful UI message alone does not prove that the
right record was saved.

## A. Guest one-time orders

Repeat the baseline for both **standard** and **premium**, and for each
available delivery method: **address**, **Speedy office**, and **Speedy
automat**. Mark the Speedy cases blocked if the widget cannot be used safely.

1. Open `/order`, select a one-time box. For premium, select upper and lower
   clothing sizes. Select a dietary option.
2. Continue as guest. Enter invented purchaser details. Tick "Получателят е друг
   човек" and enter a *different* recipient name and phone (the three recipient
   fields start empty). Enter a delivery note and the selected address or
   pickup point. Just above "Назад"/"Напред" type order notes in
   "Бележки към поръчката" (max 500 characters; the counter under the field
   shows `<n>/500` and typing stops at 500).
3. Continue to review. Check box, the "Хранителни ограничения" card (premium:
   "Хранителни ограничения и размери", with sizes; standard: no sizes row),
   the "Бележки към поръчката" card right after it (it shows the typed text,
   has no "Редактирай" button and is absent when no notes were typed),
   purchaser, actual
   recipient, delivery destination, delivery note, delivery fee and total. Confirm.
4. Expect a thank-you page with an order number. Check the local order record:
   it is a one-time order, has no customer account, and matches the reviewed
   recipient, destination, delivery note, order notes (`additional_notes`),
   delivery method and amounts. With no sports, colours or flavours,
   `wants_personalization` is false even though notes were entered.

Additional checks:

- [ ] Order notes: reload `/order` after typing them: the text is still in the
  field. After review, go back, change the notes and use the browser's
  Forward (or open `/order/confirm`): you land on `/order`; "Напред" then shows
  the new text on review. The field is shown to guests, to logged-in customers
  (also with saved addresses) and to staff ordering a subscription for a
  customer (once the customer is set), and not for a revealed box. A notes
  text of more than 500 characters sent to the API is rejected with
  "Бележките са прекалено дълги." and no order is created.
- [ ] On a fresh visit, leave the premium upper or lower size unselected: delivery
  details must not become available until both are chosen.
- [ ] On a fresh visit, leave dietary selection empty, then select `Други`
  without detail: delivery details must not become available until a valid
  choice is complete.
- [ ] Once the delivery details have appeared they stay on screen for the rest
  of the visit. Fill the guest contact and address, then tick `Други` without
  detail (or untick every dietary option, or switch from a standard to a premium
  box): the delivery form and everything typed stay in place. Press "Напред":
  the page stays on `/order`, scrolls to the problem and shows the inline
  message ("Опиши какво е ограничението.", "Избери поне един отговор." or
  "Избери размер за горна и долна част."); each message disappears as soon as
  the answer is valid, and "Напред" then opens review.
- [ ] Reload `/order` after typing guest contact and address (also the
  guest/login choice, delivery method and a picked Speedy office): the same
  values are still in the form.
- [ ] The review page opens only for details confirmed with "Напред". On review,
  go back with the browser, change anything (an address field, `+ Добави нов
  адрес`, a saved card, the guest/login choice, the box or an answer) and then
  use the browser's Forward: you land on `/order` instead of review. Leaving
  `+ Добави нов адрес` with `← Назад към запазените адреси` restores the saved
  address; "Напред" then shows it on review. A non-default saved address that
  was confirmed, then `+ Добави нов адрес` and a reload: `← Назад към
  запазените адреси` and "Напред" show that address on review, not the default.
- [ ] Guest, checkbox "Получателят е друг човек" left unticked (the default):
  the address, Speedy office and Speedy automat cards show no "Име на
  получател", "Фамилия на получател" or second "Телефон" field. The review and
  the saved order (`shipping_address` first and last name and phone) use the
  purchaser's name and phone, also after changing the purchaser's name or
  phone while typing. Tick it, type a different recipient and untick it: the
  review and the saved order use the purchaser again. Tick it, enter a
  different recipient, go to review and back (or reload): it is ticked with
  the recipient filled in. A logged-in customer's address form still shows
  the three recipient fields with no checkbox.
- [ ] Enter invalid or missing required contact/address fields: inline errors
  appear and the order is not submitted. Correct them and retry.
- [ ] On review, edit delivery details and return: the changed values appear
  in review and in the saved order.
- [ ] Click confirmation twice rapidly: only one order is created.
- [ ] Place an order with no sports, colours or flavours (personalization off)
  but with a dietary choice (try `Други` with a detail) and, for premium,
  sizes. In the staff email preview (`/api/admin/email-preview?template=order-confirmation-simple`)
  the "Твоите предпочитания" block shows the dietary detail and sizes while
  "Персонализация: Не" stays. In the admin order row (`/admin/orders`,
  expand the order) the same dietary detail and sizes are listed together with
  "Без персонализация". If you untick `Други` while another dietary option
  stays selected, the detail text must not appear in the order row.
- [ ] Reload review before submission: valid entered data remains reviewable;
  incomplete required selections return the customer to `/order`.
- [ ] Track the order you placed at `/order/track` with its number and
  purchaser email (the lookup allows 5 tries per 15 minutes per IP). The
  "Предпочитания" card shows the dietary choice with its `Други` detail, the
  sizes, and the order notes; sports, colours and flavours appear only when
  personalization was chosen. The delivery note appears as "Бележки за
  доставка". An order with none of these saved has no "Предпочитания" card.
  - [ ] Track the same order again with the email in different letter case and
    with spaces around it (e.g. `  Name@Example.COM `); the order is found.
    Then try `%@%.%` and `*@*.*` as the email with a real order number; both
    must show "not found" and never reveal an order.
## B. Customer and saved addresses

Register and confirm an invented customer through local Auth, then sign in.
Email confirmation requires the local Auth redirect configuration described
above. Repeat the one-time baseline as this customer.

- [ ] Enter a new address, place an order, and check that the order belongs to
  this customer and its recipient and delivery snapshot match review.
- [ ] Use a saved address on another order. Check that the selected address,
  recipient and delivery method appear on review and in the order.
- [ ] With two saved addresses, choose one, go to review, edit, select the
  other and confirm. Only the newly selected address should be used.
- [ ] Where safely available, repeat saved-address selection for an office and
  an automat; check the selected point and its delivery method.
- [ ] Use a customer whose profile has no phone, supply a valid recipient
  phone and place an order. It should not be rejected for the missing profile
  phone.
- [ ] Open the order as its owner at `/account/orders/<number>`. The
  "Предпочитания" card and the "Бележки за доставка" line match what was
  entered at checkout, with the same personalization rule as in A.
- [ ] In another customer session, try to open the first customer's order and
  subscription through the UI. Access must be denied.

## C. Subscriptions

For each combination of **standard / premium**, **monthly / every three
months**, and each safely available delivery method:

1. As a signed-in customer, select the subscription and its frequency, answer
   dietary and premium-size questions, and enter or select delivery details.
2. Review and confirm. Expect the subscription success page.
3. Inspect the subscription and its saved address: customer ownership, box,
   frequency, preferences, recipient, delivery method and price must match the
   selection. Check that a selected existing address was not replaced by an
   unintended new one.

- [ ] Signed out, select a subscription: guest checkout must not be offered.
- [ ] If safe email delivery or a mock is available, test inline registration
  and inline login: a wrong code is rejected; a valid code signs in and
  checkout can continue. Otherwise mark both blocked, not passed.
- [ ] If a local staff account is available, create a subscription for a
  different customer. Confirm the subscription **and** new address belong to
  the selected customer, not the staff account.

## D. Personalization after checkout

For a new guest one-time order, a signed-in customer's one-time order, and a
subscription (include a premium case):

1. On the success page, open the personalization action. Change dietary
   preferences and, where offered, sports, colors or flavors. For a
   premium box also change both sizes. The popup has no "Допълнителни бележки"
   section: the notes typed on `/order` stay as stored after saving (check
   `additional_notes` on the order or subscription). Notes are still
   editable in the account's subscription preferences (up to 1000
   characters; clearing the field removes them).
2. Save. Expect a success indication; inspect the corresponding order or
   subscription and confirm the values were saved to the correct record.
   For a one-time order the save is also recorded in `order_changes` (one row
   per changed area, author "guest" or "customer") and one "Поръчката е
   променена" email listing old and new values is sent (preview:
   `/api/admin/email-preview?template=order-updated`). The popup only saves
   while the order is "Изчакваща" or "Потвърдена".
3. Create another order, open the editor, make a change, then cancel. Confirm
   the record was not changed; reopen the editor and check it remains usable.

For one-time orders, the edit link is temporary and single-use. After a
successful save, a second attempt using that same authorization must not
change the order. Reopening the browser or waiting for expiry is not a
substitute for a controlled token-expiry test; leave that to a dedicated local
test fixture. For subscriptions, preference updates require the correct
customer session. Do not include tokens in screenshots or reports.

If a later generated order can be created safely in the local environment,
compare it with an earlier order: new subscription preferences should appear
in the later snapshot without rewriting the earlier order. Otherwise mark
this case blocked.

## E. Promotions and recovery

- [ ] Apply the seeded `TEST10` promo through `/?promocode=TEST10`; review a
  qualifying order. Check the discount and total on review and on the saved
  record. Use current local catalog prices rather than assuming fixed prices.
- [ ] Wildcard-like promo inputs `%` and `T%` (e.g. `/?promocode=T%25`) must
  be rejected as invalid and must not apply `TEST10`.
- [ ] With a local staff account, disable a test promo **after** it appears on
  review but before confirmation. Submission should be rejected, with no
  order or subscription created at the undiscounted price. Remove the promo
  using the offered action, review the new price and retry.
- [ ] On a subscription retry, confirm that only the intended saved address
  is used and no duplicate subscription is created.
- [ ] If a local one-time-to-subscription conversion link is available, check
  that its displayed inherited promo is saved; remove a stale promo and retry.
  Clear inherited notes and verify the new subscription keeps them cleared
  while the original order stays unchanged. Never use a real customer link.

## F. Special cases and presentation

- [ ] With an appropriate local revealed-box fixture, order standard and
  premium revealed boxes. They should use the selected revealed cycle and
  fixed contents, without offering post-order personalization.
- [ ] Open `/order/convert` and `/subscription/convert` without a token and
  with an invented invalid token. Expect an error, not a confirmation form.
  A successful legacy preorder conversion needs a separate local fixture;
  mark it blocked if none exists.
- [ ] Repeat one complete checkout at a narrow mobile viewport. Confirm fields,
  totals, error messages and buttons remain readable and usable without
  horizontal page overflow.
- [ ] If a safe local failure can be induced, check that a failed submission
  displays an error and retry does not create duplicates. Do not disable or
  interfere with another person's shared services to induce a failure.

## G. Changes, cancellation and staff review after checkout

Emails (order updated, cancellation, guest code) go through Brevo; without a
safe Brevo setup read the guest code from `order_guest_codes` in the local
database and check email content in the staff previews
(`/api/admin/email-preview?template=order-updated`, `order-cancelled`,
`order-cancelled-staff`).

- [ ] As the owner, open a pending order at `/account/orders/<number>` and use
  "Промени предпочитанията" and "Промени доставката"
  (pick another saved address or add one with "+ Добави нов адрес"). Each save
  shows "Потвърди промените" with old → new values; "Назад" saves nothing.
  After "Потвърди промените" the page shows the new values and
  `order_changes` has one row per changed area (author "customer").
- [ ] Change the delivery method: the confirmation shows the new total, and
  `delivery_fee_eur` matches the method's price in `delivery_pricing`. The saved
  address itself is not changed; the order stores its id and a new snapshot.
- [ ] For an order generated by an active or paused subscription, the
  confirmation offers "Само тази поръчка" and "Тази поръчка и абонамента";
  the second also changes the subscription's dietary, sizes, personalization or
  address (not notes or contact), and only one email is sent.
- [ ] As a guest, track an order at `/order/track`, press "Изпрати ми код",
  enter the code and make the same changes (address form, or Speedy office
  where safely available). A wrong code shows "Грешен код. Опитай отново.";
  five wrong codes make it stop working. Another browser stays locked.
- [ ] After a correct guest code, the remaining edit time counts down from
  30 minutes. Reload and track the order again: it continues from the same
  expiry. At zero, a message offers a new code.
- [ ] Set the order to "В обработка" (or add a waybill): the account page and
  the tracking page no longer offer changes; with only a waybill, delivery
  changes and cancellation are refused but other changes still work.
- [ ] "Откажи поръчката" → "Да, откажи поръчката": the status is "Отказана",
  the timeline note is "Отказана от клиента" ("Отказана от клиента (гост)" for
  a guest, without name or email), a used promo code's `current_uses` drops by
  one, and the customer and `ADMIN_EMAIL` emails are attempted.
- [ ] As staff, set a pending order with a promo code to "Отказана": the
  customer email is attempted and the promo use is released; an order with a
  waybill is refused until the waybill is cancelled.
- [ ] As staff, "Поръчки" in the menu shows a red count for unreviewed
  customer cancellations and an orange one for other changes. "Промени от
  клиенти" lists cancellations first; guest entries show "Гост" and e.g.
  "Отказана от гост: <name>, <email>"; the type filter works; "Прегледано"
  moves the entry to "Прегледани" with your name and the time.

## Result summary

- Branch and commit:
- Date, browser and viewport:
- Local database/project and app port (no credentials):
- Cases passed / failed / blocked / not run:
- External integrations or fixtures unavailable:
- Issue details and invented order numbers:
