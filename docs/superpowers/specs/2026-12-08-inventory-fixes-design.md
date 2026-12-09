# Inventory fixes: faster entry, quantities, part sales, stock picking

Approved 2026-12-08. Short design (small change set in `App.js`).

## Why

Adding parts one by one is slow, and two parts of the inventory system give wrong numbers: linking a multi-quantity part to a build moves every unit, and parts sold on their own never count as profit. Picking from stock in a build also shows every part regardless of category.

## Goals

- **2. Faster manual entry.** New-part form gets **Save & add another**. Category and status carry over to the next part. The name field suggests names from past inventory and build parts; picking one fills its category and last price paid.
- **4. Quantity done right.** "Paid" becomes **Paid each** (the code already treats `buy_price` as per unit). Linking a part with quantity > 1 to a build splits off one unit as its own record (In Build) and leaves the rest In Stock. Unlinking that unit, or deleting the build, merges it back into a matching In Stock record (same name and price) or returns it to stock as its own record.
- **5. Parts sold on their own.** A **Sell** action on a part asks for quantity, platform, price, fees (pre-filled from platform fees), shipping and date. Selling part of the quantity splits the record. Part sales count in the Money tab, the Overview net profit, the profit breakdown (own "Parts sold" lines) and the tax CSV.
- **6. Smarter stock picking.** A build slot's **Pick from stock** lists in-stock parts of that slot's category first, then the rest under "Other parts". A part gets **Put in build…**: choose an unsold build; the part goes into the slot for its category, asking before replacing a filled slot.

## Non-goals

- Screenshot or chat import (separate design; must run on the phone with no Apple Intelligence and no large model download).
- Lot purchases, purchase details, list upgrades, barcode scanning.

## Constraints

- Existing data keeps working with no migration. Parts without sale fields behave as today.
- Old "Sold" parts that only have `sell_price` count as a sale at that price with no fees, dated by `soldAt` if present.
- Single-file `App.js`, existing shared components (`Field`, `Select`, `Row`, `Group`, `Segmented`, `FormScroll`).

## Approaches

One sensible way: extend the existing inventory record (`quantity`, `buy_price`, `status`, `sell_price`) with a `sale` object (`{ qty, platform, price, fee, feeType, shipping, at }`) and split records on link or sale. A separate sales ledger was considered and dropped: it adds a second place to keep in sync for no gain at this scale.

## Left to the builder

- Exact layout of the Sell sheet and the "Put in build…" picker.
- How suggestions render under the name field.
