-- Sandbox only. Restores the fixed fixture invoices used by the browser suites to a known state.
-- Deletes cost rows and receipt rows for those fixtures, plus leftover suite invoices. Never run against production.
begin;
delete from job_receipts where invoice_id in ('a0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000003','b0000000-0000-4000-8000-000000000001') or id::text like 'd0000000-%';
delete from job_expenses where invoice_id in ('a0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000003','b0000000-0000-4000-8000-000000000001') or id::text like 'd0000000-%';
delete from invoice_payments where invoice_id in ('a0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000003','b0000000-0000-4000-8000-000000000001');
delete from invoices where user_id = 'b3368148-ede1-4b62-bee5-516c91898fa2' and customer_name in ('Delete Me Customer', 'Fixme', 'Fixme Customer') and id not in ('a0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000003');

insert into invoices (id, user_id, number, customer_name, customer_email, issued_on, status, subtotal_cents, tax_rate_bps, tax_cents, total_cents, public_token, doc_type, language, reminders_sent, view_count, reminders_off, sent_at, paid_at, paid_via, last_reminder_at)
values
 ('a0000000-0000-4000-8000-000000000001','b3368148-ede1-4b62-bee5-516c91898fa2',101,'Test Customer One','','2026-12-20','unpaid',100000,0,0,100000,'fixture-a01-token-0001','invoice','en',0,0,false,'2026-12-20 08:15:35+00',null,null,null),
 ('a0000000-0000-4000-8000-000000000002','b3368148-ede1-4b62-bee5-516c91898fa2',102,'Test Customer Two','','2026-12-20','unpaid',50000,0,0,50000,'fixture-a02-token-0002','invoice','en',0,0,false,null,null,null,null),
 ('a0000000-0000-4000-8000-000000000003','b3368148-ede1-4b62-bee5-516c91898fa2',103,'Test Estimate','','2026-12-20','unpaid',30000,0,0,30000,'fixture-a03-token-0003','estimate','en',0,0,false,null,null,null,null),
 ('b0000000-0000-4000-8000-000000000001','78fd7671-61c0-4a26-b1e6-5532c56fd57a',201,'Other Contractor Customer','','2026-12-20','unpaid',40000,0,0,40000,'fixture-b01-token-0004','invoice','en',0,0,false,'2026-12-20 08:15:35+00',null,null,null)
on conflict (id) do update set
  status = 'unpaid', paid_at = null, paid_via = null, reminders_sent = 0, last_reminder_at = null, reminders_off = false,
  customer_name = excluded.customer_name, doc_type = excluded.doc_type, sent_at = excluded.sent_at, total_cents = excluded.total_cents, subtotal_cents = excluded.subtotal_cents, tax_cents = 0;

-- Line items: one deterministic line per fixture invoice.
delete from line_items where invoice_id in ('a0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000003','b0000000-0000-4000-8000-000000000001');
insert into line_items (invoice_id, position, description, quantity, rate_cents) values
 ('a0000000-0000-4000-8000-000000000001', 0, 'Fictional kitchen repair', 1, 100000),
 ('a0000000-0000-4000-8000-000000000002', 0, 'Fixture work', 1, 50000),
 ('a0000000-0000-4000-8000-000000000003', 0, 'Fixture estimate', 1, 30000),
 ('b0000000-0000-4000-8000-000000000001', 0, 'Fixture work', 1, 40000);
-- Seed one fixed cost on I102 so the 'delete blocked by costs' check has a cost to find.
insert into job_expenses (id, user_id, invoice_id, kind, description, amount_cents)
values ('f0000000-0000-4000-8000-000000000102', 'b3368148-ede1-4b62-bee5-516c91898fa2', 'a0000000-0000-4000-8000-000000000002', 'material', 'Fixture seed cost', 1000);
commit;
