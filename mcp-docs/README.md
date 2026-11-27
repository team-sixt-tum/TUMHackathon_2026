# Sixt Customer MCP (hackaTUM 2026 stage)

Endpoint: `https://hackatum26-mcp-stage.goorange.sixt.com/customer/mcp`
Server: "Sixt Rent Booking Customer Service" v1.0.0, protocol `2025-06-18`, plain JSON over HTTP POST (no SSE, no session id header needed).

All real responses are in [responses/](responses/), captured 2026-11-27 with [call.py](call.py):

```bash
python3 call.py <out.json> <ToolName> '<json args>'   # or: python3 call.py out.json tools/list
```

Each file is the full JSON-RPC response. Successful tool calls carry the data twice: as `result.content[0].text` (a JSON string) and as `result.structuredContent` (an object). Errors come back as `result.isError: true` with a plain-text message in `content[0].text`, not as JSON-RPC errors.

## Gotchas
- **Cloudflare blocks some user agents.** Python's default `Python-urllib` gets a 403 (error 1010). curl's user agent and a custom one (`mcp-explorer/1.0`) both work.
- **Always send `"params": {}`.** `tools/list` without `params` returns `internal_server_error`.
- **Not logged in.** CreateBooking returns `missing_driver_fields` straight away, so ConfigureDriver is **mandatory** (the tool descriptions say it is usually optional; that only holds when logged in).
- **Every response includes `next_step`**, the name of the tool to call next. You can drive the flow with it.
- **Prices:** `total_price` is a string such as `"158.28 EUR"`. Per-item prices are `price_label` strings. Protection `price` is a float.
- **Drafts expire.** A draft booking and its offer expire about 60 min after GetOffers (`expires_at` in the summary).
- **Phone numbers need a country code** (`+49…`), otherwise ConfigureDriver rejects them.
- **New reservations appear after a delay.** GetBooking can take up to ~1 min to find one; it found ours immediately.

## Booking flow
`SuggestLocations → SelectLocation (pickup) → SelectLocation (return) → GetOffers → CreateBooking → GetMileagePlans → ConfigureMileagePlan → GetProtectionPackages → ConfigureAddOns(packages) → GetAddOns → ConfigureAddOns(product_options) → ConfigureDriver → GetBookingSummary → ConfirmBooking`

Existing reservation: `GetBooking → CancelBooking(confirmed=false) → CancelBooking(confirmed=true)`

## Tools

| # | Tool | What it does | Key input | Key output | Sample |
|---|------|-------------|-----------|------------|--------|
| 1 | **SuggestLocations** (read-only) | Free-text search for branches, airports, cities and addresses. | `query`, opt. `location_purpose` (1=pickup, 2=return), `vehicle_type` (1=car, 2=truck), `language` | `suggestions[].location` → `location_id` (`BRANCH:<id>`), `title`, `type` (airport / car_rental / train_station), `is_sixt_branch`, `opening_hours.summaries` (days 1–7, 8 = holidays?) | [01](responses/01_SuggestLocations.json), [01b Berlin, 10 hits](responses/01b_SuggestLocations_city.json) |
| 2 | **SelectLocation** | Turns a `location_id` into a `location_selection_id` for one purpose. Call once for pickup and once for return. For a city or address it returns nearby branches instead (not reproduced: every query only returned branches). | `location_id`, `location_purpose` | `location_selection_id` (UUID), `formatted_address`, `position{lat,lng}`, `is_serviceable` | [02 pickup](responses/02_SelectLocation.json), [02b return](responses/02b_SelectLocation_return.json) |
| 3 | **GetOffers** (read-only) | Lists available cars and prices, 8 per page. Many filters. | `pickup/return_location_selection_id`, `pickup/return_date` (YYYY-MM-DD), opt. `pickup/return_time` (HH:MM), `car_group_types[]`, `show_cheapest_only`, `show_most_expensive`, `show_electric_only`, `min_bags_count`, `min_passengers_count`, `transmission_type`, `has_navigation`, `driver_age`, `offer_matrix_id` + `page` for paging | `offer_matrix_id`, `total_offers`, `total_pages`, `has_more`, `offers[]` → `offer_id`, `title` (e.g. "Fiat 500"), `group_type`, `vehicle_images_v2` (S/M/L PNG URLs), transmission, passengers, bags, `price_total` / `price_per_day` `{display_amount{currency_code,value}}`, `is_electric`, `is_hybrid` | [03 page 1](responses/03_GetOffers.json) (116 offers / 15 pages), [03b page 2](responses/03b_GetOffers_page2.json) |
| 4 | **CreateBooking** | Creates a **draft** booking from an offer. Nothing is reserved yet. | `offer_matrix_id`, `offer_id` | `booking_id`, `vehicle`, `total_price`, `mileage_plans[]`, `packages[]`, `addons[]`, `missing_driver_fields`, `driver_warning` | [04](responses/04_CreateBooking.json) |
| 5 | **GetMileagePlans** | Lists the mileage options. If there is only one, it has `auto_selected: true` and you skip ConfigureMileagePlan. | `booking_id` | `mileage_plans[]` → `plan_number`, `title` ("900 km" / "Unlimited kilometers"), `extra_mileage_cost` or `price_label`, `is_selected` | [05](responses/05_GetMileagePlans.json) |
| 6 | **ConfigureMileagePlan** | Selects a mileage plan. | `booking_id`, `plan_number` | Full booking state (vehicle, plans, packages, addons, `total_price`) | [06](responses/06_ConfigureMileagePlan.json) |
| 7 | **GetProtectionPackages** (read-only) | Lists the protection packages. | `booking_id` | `packages[]` → `id`, `name`, `features[]`, `price` (float/day), `price_label`, `deductible_text`, `stars` (1–3), `icon_url` | [07](responses/07_GetProtectionPackages.json) |
| 8 | **ConfigureAddOns** | Sets the protection package (`packages: [id]`) and/or extras (`product_options: [{charge_code, quantity}]`, quantity 0 removes one). Extras you don't mention stay as they are. | `booking_id`, `packages`, `product_options` | Full booking state + new `total_price` | [08 protection](responses/08_ConfigureAddOns_protection.json), [10 extras (GPS)](responses/10_ConfigureAddOns_extras.json) |
| 9 | **GetAddOns** (read-only) | Lists the extras: GPS, child seats, additional driver, snow chains, cross-border driving, and single protection items (`is_protection: true`). | `booking_id` | `addons[]` → `charge_code`, `title`, `description`, `price_label`, `max_quantity`, `is_selected`, `is_protection` | [09](responses/09_GetAddOns.json) |
| 10 | **ConfigureDriver** | Sets the driver details. Required when not logged in. | `booking_id`, `first_name`, `last_name`, `email`, `phone_number` (+CC), `date_of_birth` (YYYY-MM-DD), opt. address, `tax_id`, `company`, `clear_*` flags | `driver{}`, `missing_driver_fields` (empty = OK), `total_price` (can change with age) | [12](responses/12_ConfigureDriver.json), [12a invalid phone → error](responses/12a_ConfigureDriver_invalid.json) |
| 11 | **GetBookingSummary** (read-only) | Shows everything before confirming: vehicle, times, mileage, protection, add-ons, driver, terms, itemised price, expiry. | `booking_id` | `total_price`, `price_breakdown[]` (rental charges, taxes and fees, discounts, total), `terms[]` → `consent_id`, `text`, `type`, `confirmation` (optional / none), `payment_plan` ("pay on pickup"), `payment_required_at_booking`, `expires_at`, `missing_driver_fields` | [11](responses/11_GetBookingSummary.json), [11a before driver set](responses/11a_GetBookingSummary_missing_driver.json) |
| 12 | **ConfirmBooking** (destructive) | Turns the draft into a real reservation. Pay at pickup. | `booking_id`, `confirmed: true`, `agreed_total_price` (exact string, e.g. `"158.28 EUR"`), `consent_ids` (at most one of `TEXT_MESSAGE_V2` / `NO_SMS`) | `reservation_id`, `rental_activity_id`, `driver`, times, locations, `total_price` | [13](responses/13_ConfirmBooking.json), [13a confirmed=false → error](responses/13a_ConfirmBooking_not_confirmed.json) |
| 13 | **GetBooking** (read-only) | Looks up an existing reservation. | `reservation_id`, `last_name`, `email` | `status` (OPEN / CANCELLED), `state`, `driver` (name in uppercase), `pickup` / `return` `{branch_id, branch_name, at}`, `vehicle_group` (ACRISS-like, e.g. MBMR), `is_prepaid`, `cancellation_date` | [14](responses/14_GetBooking.json), [14a wrong email → error](responses/14a_GetBooking_wrong_email.json), [14b after cancel](responses/14b_GetBooking_after_cancel.json) |
| 14 | **CancelBooking** (destructive) | Two steps: `confirmed=false` returns a quote, then `confirmed=true` with `agreed_amount` and `agreed_currency` cancels. | `reservation_id`, `last_name`, `email`, `confirmed`, `agreed_amount`, `agreed_currency` | `can_cancel`, `cancellation_cost{amount,currency}`, `cancelled`, `message` | [15a quote](responses/15a_CancelBooking_quote.json), [15 cancelled](responses/15_CancelBooking.json) |

Also: [00_tools_list.json](responses/00_tools_list.json), the full `tools/list` with every input schema and parameter description.

## Test run used
Munich Airport (`BRANCH:11`) → same, 2026-12-10 10:00 to 2026-12-13 10:00. Fiat 500 (`MBMR`), unlimited km (+2 €), Smart Protection, GPS. Total 64.99 € → 158.28 €. Dummy driver Max Mustermann / max.mustermann@example.com. Reservation `9701427908` was confirmed and then **cancelled** (cost 0 €).
