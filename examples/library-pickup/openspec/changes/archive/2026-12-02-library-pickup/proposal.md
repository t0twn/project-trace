## Why

When the reader first in line cancels a reservation for a returned book, the next reader needs to be able to collect it at the desk.

## What Changes

- Keep reservations for one copy in the order readers place them.
- Show who can collect the copy after a return or cancellation.
- Let the eligible reader collect the copy and reject a pickup by another reader.

## Capabilities

### New Capabilities

- `library-pickup`: ordered reservations and pickup for a single copy.

## Impact

The library desk CLI, its local circulation record and the pickup rules.
