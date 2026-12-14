# Fulfilling orders (ClothSeeker team)

Open **Admin → Orders**. The tabs follow the work:

| Tab | What to do |
|---|---|
| **Needs acceptance** | Custom designs waiting for you. Each shows the time left. **Accept** before the deadline, or **Decline & refund** with a short reason the customer will see. After 24 hours the item is refunded automatically. |
| **To make** | Accepted items (including paid tailoring quotes, which start here): **Start production**, make the garment, then upload a **front** and a **back** QC photo and click **Submit for QC**. |
| **Quality check** | Compare the photos with the design and spec sheet. **Approve QC**, or **Reject QC** with what needs fixing (it goes back to production and needs new photos). |
| **To ship** | Ready-made items: pick from stock, pack, **Mark ready to ship**. Then **Ship with Mock Courier**, for ready-made and approved custom items alike. |
| **Shipped** | Waiting for the courier. Updates arrive automatically; in this prototype use **Simulate courier** (in transit / out for delivery / delivered). |

## On an order page

- **Spec sheet (PDF):** print it for the workshop. It has everything needed to make the garment and a QR code back to the order, but no customer contact details. [screenshot: spec sheet]
- **Print file:** the 300 DPI transparent PNG for each placement area.
- **Sewing pattern (PDF):** only on made-to-measure T-shirts. See [Sewing a made-to-measure T-shirt](#sewing-a-made-to-measure-t-shirt).
- **Shipping label (PDF):** appears once shipped. It's a placeholder for the courier's real label.
- **Payment:** shows refunds (item and, when nothing is left to deliver, the delivery fee).
- **Timeline:** every step with who did it (customer, system, admin, courier).

## Sewing a made-to-measure T-shirt

A T-shirt the customer designed from a blueprint has a **Sewing pattern (PDF)** link beside its spec sheet. The spec sheet lists the blueprint (cut, fit, style, size and the six measurements); the pattern is cut to them.

1. **Page 1** is the cover: the blueprint, the pieces to cut (front, back, left and right sleeve, neckband), the sewing steps, a page map and a 5 cm check square.
2. **Print at 100%** (actual size, no "fit to page"). Measure the check square: if it isn't 5 cm, print again at 100%. The first tile has another square.
3. **The tiles** (A1, A2, … B1, …) cover the whole pattern on A4. Trim each along its red frame, lay them out as in the page map (each page names its neighbours) and tape them edge to edge.
4. **The full-size page** after the tiles is the same pattern on one sheet, for a plotter or a print shop.
5. **Reading a piece:** solid line = cut, dashed = stitch. Seam allowance is 1 cm, 2.5 cm on the hem and cuffs, already included. The arrow is the grain line (along the fabric's length). The mark at the top of each sleeve goes to the shoulder seam. The neckband is cut in rib, folded along its dashed centre line, and stretched onto the neckline.
6. **Placement pages** come last: one per piece and finish (print, embroidery, sequins), with the piece's outline and its artwork at true size. Lay one over the cut piece, matching the outline, to place the print or embroidery. The print files themselves are still the source for printing.

The pattern has no customer contact details.

## Good to know

- Every action is recorded in the audit log.
- You can only take the actions that make sense for the item's current status; anything else is refused with a message.
- Refunds are processed automatically. If one shows "pending", the system retries it.
