# Decision log: company facts

## Fixes

- One resource client for list, read, create, update and verify.
  - Those are one fact. Splitting the client would hide that one change touches all of them.
- Leave access on the section engine.
  - `canActForSection` is the check. The route does not also call `can(role, action)`.
- Do not add `@refinedev/core`.
  - The methods are the data-provider shape. React Query is already the cache.
- The source is text on the fact, not a second knowledge row.
  - A rate may be entered before any file is in the store. The value still has to occur in that text.

## Kept special cases

- `verifiedAt` clears when the value changes. A review date is independent of verification.
- Platform admin may edit a fact without holding its owner section. The Admin role already holds every section. A custom role with only platform admin needs `bid` as well, or the pipeline route is 404.
- Retention is not implemented. The owner has not set a period.

## Not done

Nothing here fills a proposal or calls a model.
