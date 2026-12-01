# library-pickup Specification

## Purpose

Give the next waiting reader a returned copy when the first reservation is canceled.

## Requirements

### Requirement: Preserve reservation order
<!-- id: REQ-QUEUE -->

The desk SHALL retain active reservations for a copy in the order readers placed them, across CLI invocations.

#### Scenario: Two readers reserve the same copy
<!-- id: SCN-QUEUE -->

- **WHEN** one reader reserves the copy and another reserves it from a fresh CLI process
- **THEN** the reservation queue contains both readers, first reader followed by second reader

### Requirement: Honor the next reservation at pickup
<!-- id: REQ-HANDOFF -->

The desk SHALL grant pickup only to the first active reservation for an available copy. If that reader cancels, pickup eligibility SHALL pass to the next reader in the queue.

#### Scenario: The first reader cancels after the book is returned
<!-- id: SCN-HANDOFF -->

- **WHEN** two readers have reserved a copy that is still on loan
- **THEN** neither reader is eligible to collect it
- **WHEN** the copy is returned
- **THEN** the first reader alone is eligible and a pickup attempt by the second reader is refused
- **WHEN** the first reader cancels
- **THEN** the second reader is eligible and a pickup attempt by the first reader is refused
- **WHEN** the second reader collects the copy
- **THEN** pickup succeeds and the desk shows no eligible reader
