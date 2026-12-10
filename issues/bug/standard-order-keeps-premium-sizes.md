# [Bug]: A standard-box order can be saved with clothing sizes left over from a premium box

Template: Bug (`.github/ISSUE_TEMPLATE/bug.yaml`)
Labels: `bug`

### Router

App Router

### Next.js version

16.0.10

### Bug description

On `/order`, a customer who first chooses a premium box and picks upper and lower sizes, then switches to a standard box, keeps those sizes in the order store (`store/orderStore.ts`). `transformOrderToApiRequest` and `transformOrderToSubscriptionRequest` (`lib/order/transform.ts`) send `sizes` whenever a size is set, regardless of the box, and `POST /api/order` (`app/api/order/route.ts`, `effectiveSizes`) saves them as `size_upper` / `size_lower`. The confirm page hides sizes for standard boxes (run 1, phase 3), so the customer does not see them, but staff do: the admin order row and the confirmation email show them, and they look like a real request.

Changes after checkout are not affected: the order editing added in run 2 (`lib/order-edit/service.ts`) saves sizes only for premium boxes.

Found by reading the code while planning the order flow improvements. Not reproduced in a running app. Not checked: `POST /api/subscription` (it likely behaves the same through `transformOrderToSubscriptionRequest`).

### Steps to reproduce

1. Open `/order`, choose a premium one-time box and pick both sizes.
2. Switch to a standard one-time box, answer the dietary question, fill the delivery details and confirm.
3. In the local database, the new order has `box_type` standard and non-empty `size_upper` / `size_lower`.

### Expected behavior

Sizes are only saved for premium boxes: cleared in the store when switching to a standard box, not sent by the transforms, and ignored by `POST /api/order` and `POST /api/subscription` for standard boxes.

### Logs / stack traces

```shell
None. Found by code reading.
```

### Environment

Development

Found while working on the order flow improvements (run 2, branch `agents/order-flow-improvements-run2`).
