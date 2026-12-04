# [Bug]: Delivery details typed in the order form stay in the browser tab after sign-out and can show up for the next customer

Template: Bug (`.github/ISSUE_TEMPLATE/bug.yaml`)
Labels: `bug`

### Router

App Router

### Next.js version

16.0.10

### Bug description

The order form keeps its draft in `useOrderStore` (`store/orderStore.ts`), persisted to `sessionStorage` under `fitflow-order-storage`. The draft is not tied to the customer who typed it, and signing out does not clear it:

- `components/AuthProvider.tsx` clears the auth store on sign-out but leaves the order draft alone.
- `components/order/OrderStepDetails.tsx` restores the draft (contact, recipient name and phone, street, city, Speedy office) into the form on mount without checking who is logged in.

So on a shared computer, in the same tab, a customer's name, phone, address and (for a guest) email can appear in the next person's checkout after the first person signs out or leaves.

This is not new. It already happened before the order flow improvements (run 1) for anything the customer had confirmed with "Напред", because that button writes the details to the store. Phase 4 of run 1 saves the details to the store while the customer types, so it also covers details that were never confirmed.

This was found by reading the code during review of phase 4. It was not reproduced in a running app. Not checked: whether `sessionStorage` is cleared elsewhere (for example on closing the tab, which does clear it, or by a different flow), and whether the same applies to the subscription and admin on-behalf flows.

### Steps to reproduce

Not run. To check, authenticated customer first (a signed-in customer cannot fill the guest form):

1. Log in as customer A (with or without saved addresses), open `/order`, choose a box and answer the questions.
2. If A has saved addresses, click `+ Добави нов адрес`. Choose `До адрес` and fill every required field (recipient name, phone, city, postal code, street), but do not press `Напред`.
3. Sign out and go to `/order` again in the same tab (or sign in as customer B in that tab).
4. See whether the typed recipient, phone, city and street are in the form. Repeat after pressing `Напред` once, with the same complete address. This is the case that predates run 1: before phase 4 nothing reached the store without a complete, valid address.

Guest case, checked separately: on `/order` choose `Продължи като гост`, fill contact, recipient and address, do not press `Напред`, then sign in as a customer in the same tab and open `/order`. Check whether the guest's name, phone and address show in that customer's form. Since phase 4 these details are saved while typing; before it they reached the store only with `Напред` and a valid form.

### Expected behavior

The order draft belongs to the customer who typed it. On sign-out, or when the signed-in account changes, the draft is cleared or ignored. A reload by the same customer, or by the same guest, keeps the draft as it does today.

### Logs / stack traces

```shell
None. Found by code reading.
```

### Environment

Development

Not tested on preview or production. Found while working on the order flow improvements (run 1).
