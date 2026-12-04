# [Bug]: Order tracking matches the email as a pattern, so wildcard characters can match another customer's order

Template: Bug (`.github/ISSUE_TEMPLATE/bug.yaml`)
Labels: `bug`

### Router

App Router

### Next.js version

16.0.10

### Bug description

The public order tracking lookup (`GET /api/order/track?email=...&order=FF-XXXXXX-XXXXXX`) is meant to return an order only to someone who knows both the order number and the purchaser's email. By reading the code, the email is not compared exactly:

- `getOrderByNumberAndEmail` in `lib/data/orders.ts` filters with `.ilike`, which treats the email as a pattern. `%` and `_` are wildcards in it.
- The email check, `EMAIL_REGEX` in `lib/catalog/validation.ts`, accepts `%` and `_` in the address, so a pattern such as `%@%.%` passes validation and reaches the query (a bare `%@%` does not, because the regex requires a dot in the domain).

A caller who knows only a valid order number could therefore possibly get the order back without the real email. The response already contains the purchaser's name, the shipping address and phone, the box and the price. The order flow improvements (run 1), phase 2, adds the saved preferences (dietary details, sizes, sports, colours, flavours) and the free-form order notes to that response, so more personal text would be exposed if the lookup can be bypassed.

This was found by reading the code only. It was not exploited or tested against a running app, so it is not confirmed that a wildcard email returns an order. Order numbers are not easy to guess, and the route allows 5 lookups per 15 minutes per IP, which limits but does not remove the risk.

### Steps to reproduce

Not run. To check: place a guest order, then call `/api/order/track?order=<its number>&email=%25@%25.%25` (URL-encoded `%@%.%`) and see whether the order is returned. The runtime result has not been verified; the example was only checked against `EMAIL_REGEX`.

### Expected behavior

The order is returned only when the email equals the purchaser's email, ignoring case. Compare exactly (for example lower-case both sides with `.eq`, or escape `%`, `_` and `\` before `ilike`), and consider rejecting `%` and `_` in the tracking email. Check any other place that uses `.ilike` with a browser-supplied email.

### Logs / stack traces

```shell
None. Found by code reading.
```

### Environment

Development

Not tested on preview or production. Found while working on the order flow improvements (run 1).
