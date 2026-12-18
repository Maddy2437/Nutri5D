# Nutri5D: Shopkeeper guide

Plain steps for everyday use. Screenshots use sample data, not a real shop. If a screen asks for something this guide does not mention, stop and ask the person who set up the system.

## 1. Signing in
Open the shop's web address, type your email and password, and press **Sign in**. When you finish, press the sign-out button at the bottom left of the menu. You are signed out automatically after about eight hours.

![Sign in](images/01-login.png)

Staff can bill customers and look things up. Only the **owner (administrator)** sees suppliers, purchases, daily closing, exports and staff accounts.

## 2. Products and stock
Open **Inventory**. You can search, filter by category and see low or empty stock.
- **Add product:** press **Add product**, fill in the name, a unique SKU, category, what you pay, your selling price, the **MRP printed on the pack** and the GST percentage. Set the opening stock.
- **Change stock** (damaged goods, stock count differences): open the product and use the stock adjustment with a reason. Every change is kept in the stock history.
- **Expiry:** add the expiry date. After that date the product cannot be billed.
- **Selling price must not be above MRP** after GST. If it is, the bill is refused until the price is corrected.

![Products](images/02-products.png)

## 3. Adding suppliers
**Purchases** → **Suppliers**. Fill the name, phone and other details and press **Add supplier**. Click a supplier to see its bills, payments and what you still owe. To remove a supplier, open it and use **Remove supplier**. A supplier you still owe money to cannot be removed. One with past bills is archived, and its history is kept.

## 4. Recording a purchase (stock arriving)
**Purchases** → **New purchase**.
1. Search for each product and press **Add**.
2. Choose the supplier, type the supplier's **bill number** and date.
3. For each product enter quantity, cost per unit, and any discount and tax **in rupees as printed on the supplier's bill**.
4. Check the bill total against the paper bill, then press **Confirm purchase and add stock**.

Stock goes up at once and the product's cost price is updated. The same supplier bill number cannot be entered twice. Press the button only once; if the screen seems stuck, reload and check **Purchases** before trying again.

![New purchase](images/04-new-purchase.png)

**Mistake in a purchase?** Open it and use **Void purchase** with a reason. This works only if no payments are active (reverse them first) and the goods are still in stock.

## 5. Paying a supplier
Open the purchase, enter the amount and method under **Record payment**. Part payments are fine. The page shows **Paid**, **Partially paid** or **Unpaid** and the amount due. A payment entered by mistake can be undone with **Reverse** and a reason. The original entry stays on record.

## 6. Making a customer bill
Open **New Billing**.
1. Type the customer's mobile number to find them, or enter a new customer (or choose guest bill, if switched on).
2. Search and add items. The quantity cannot be more than the stock.
3. Add a discount if allowed. Check the total.
4. Enter how the customer paid. You can add several payments (for example part cash, part UPI). They must add up to the total.
5. Press **Complete sale**, then **Download PDF** or **Print**.

If the internet drops at the last moment, press **Retry checkout** on the same screen. It will not charge twice.

![Billing](images/03-billing.png)

## 7. Cancelling a bill (owner only)
Open the bill in **Sales History**, write the reason, tick that the goods are back and press **Cancel invoice**. The goods return to stock and the page lists the money **owed to the customer**, one line per payment method.
**Then actually give the money back** and, on the same page, tick the box and press the payout button for each line. Until you do, the system treats that money as still in your hands. A cancelled bill stays on record, marked **Cancelled**. It cannot be undone. Damaged goods that came back should be taken out with a stock adjustment.

![Invoices](images/05-invoices.png)

## 8. Customers
**Customers** lists everyone, with total spending. Click a name for their bills. The owner can correct name, email or address.

## 9. Staff accounts (owner only)
**Settings**, scroll to **Staff accounts**.
- **Add account:** name, email, role (Staff or Administrator) and a first password of at least 12 characters. Give it to the person privately.
- **Edit:** choose **Edit** next to a person to change details, or set Access to **Disabled** when they leave. They are signed out immediately and can be re-enabled later.
- **Reset password:** if someone forgets it, set a temporary password and tell them.
- **Change your own password** is at the top of the same area. You will be signed out and must sign in again.

You cannot disable or demote yourself. Keep at least two people you trust as administrators, if possible.

![Settings](images/07-settings-staff.png)

## 10. Daily cash closing (owner only)
At the end of the day open **Reports**.
1. Read the day's sales, payment methods, cancellations, refunds paid and supplier payments.
2. Add each cash **expense** or other cash in/out under **Add cash entry**, with a note (tea, courier, bank deposit).
3. Enter the **opening cash** (yesterday's counted cash is suggested), then **count the drawer** and enter it.
4. Check the **difference**. A difference is saved as it is, so tell the truth: it is how you spot problems. Tick the box and press **Save closing**.

Only cash is counted in the drawer. UPI, card and bank transfers are not. A day can be closed once and cannot be edited afterwards, so count carefully.

![Daily closing](images/06-daily-closing.png)

## 11. Reports and exports (owner only)
The same **Reports** page shows any past date. **CSV exports** gives spreadsheet files (open in Excel or Google Sheets) for invoices, stock movements, products, customers, suppliers, purchases, supplier payments, refunds, cash entries and daily summaries. Choose a date range or leave blank for everything. The Inventory, Sales, Customers and supplier pages also have export buttons that follow what you have filtered. These files contain customer information; keep them private.

## 12. Backups (the most important habit)
Your records live in one database. If it is lost, they are gone unless you have a backup.
- **Taking one:** whoever manages your system runs the backup (daily is recommended) and copies the file to a place **outside** the hosting company, such as an encrypted external drive or a separate cloud account.
- **Restoring:** a backup can be restored only into a brand-new empty database, so it cannot overwrite your live records. Ask your technical person to do this.
- **Test it:** at least every three months, ask them to restore a recent backup and show you the shop's latest bills in it. A backup that has never been restored is not proven.

Technical steps are in `docs/DEPLOYMENT.md`.

## If something looks wrong
Do not repeat a button press that may have worked. Reload the page and look at **Sales History** or **Purchases** first. Never share your password; the owner can reset it.
