# [Bug]: A logged-in customer with no phone in their profile cannot place a one-time order

Template: Bug (`.github/ISSUE_TEMPLATE/bug.yaml`)
Labels: `bug`

### Router

App Router

### Next.js version

16.0.10

### Bug description

A customer who is logged in and has no phone number saved in their profile cannot complete a one-time order. They fill in every field the form shows, including the recipient's phone, reach the confirmation step, press „Потвърждавам поръчката“, and the order is refused with „Телефонният номер е задължителен.“ The form gives them no field to correct.

Why it happens:

- The order API requires a contact phone and returns 400 without one (`app/api/order/route.ts`, the "Validate phone format (required)" check).
- For a logged-in customer the details step shows no contact phone field. The contact phone is taken only from the profile (`components/order/OrderStepDetails.tsx`, `setPhone(user.phone || '')`), and is left out of the request when empty (`lib/order/transform.ts`, "Optional phone").
- The recipient phone typed into the address form is sent as part of the address, but the API does not use it as the contact phone at that check.
- The register form (`app/register/RegisterForm.tsx`) does not ask for a phone, so every customer who registers there starts with an empty profile phone.

Guests are not affected: the guest form has a contact phone field.

### Steps to reproduce

1. Register at `/register` and confirm the account, or use any account whose profile has no phone.
2. Log in and open `/order`.
3. Choose „Еднократна“ → „Стандартна“, then „Не, оставам загадка за вас“.
4. On „Данни за доставка“ choose „Доставка до адрес“ and fill in every required field, including „Телефон“.
5. On „Преглед на поръчката“ press „Потвърждавам поръчката“.

Result: the page stays on the confirmation step and shows „Телефонният номер е задължителен.“ No order is created.

Automated reproduction: the skipped test `a customer without a phone in their profile can place an order` in `tests/e2e/account.spec.ts`, using the `customerWithoutPhone` test account. Remove `test.fixme` to run it.

### Expected behavior

The order is created. Either the recipient phone is used as the contact phone when the profile has none, or the logged-in form asks for a contact phone when the profile has none. The same fix should be checked for delivery to a Speedy office or automat and for subscriptions, which were not tested.

### Logs / stack traces

```shell
POST /api/order 400
{ "error": "Телефонният номер е задължителен." }
```

### Environment

Development

Observed on the local test database while writing the end-to-end tests for #270. It was not reproduced on preview or production, and it is not known how many existing customers have an empty profile phone.
