-- INDFURN Smart Catalogue — default app settings. Idempotent (keeps edited values).
-- Edit company details later in /admin/settings.
insert into public.app_settings (key, value) values
  ('default_advance_discount_rate', '10'::jsonb),
  ('company_profile', jsonb_build_object(
      'name', 'INDFURN',
      'gstin', '',
      'address', '',
      'state', 'Kerala',
      'state_code', '32',
      'phone', '',
      'email', '')),
  ('company_bank_details', jsonb_build_object(
      'account_name', '',
      'bank_name', '',
      'account_number', '',
      'ifsc', '',
      'branch', '',
      'upi_id', '')),
  ('quotation_disclaimer', to_jsonb('Subject to stock availability at the time of order confirmation.'::text)),
  ('pi_terms', to_jsonb('1. Prices are exclusive of GST; GST is charged extra as shown.
2. Goods once dispatched will be delivered as per the route-wise delivery schedule.
3. Advance discount applies only to the advance amount actually received.
4. Final billing adjustments, if any, will be made in the tax invoice.'::text)),
  ('discount_caps', '{"sales_max_pct": 5, "manager_max_pct": 10}'::jsonb)
on conflict (key) do nothing;

-- Existing installs: replace the first default wording (prices are GST-exclusive) only if the term was never edited.
update public.app_settings
   set value = to_jsonb(replace(value #>> '{}', '1. Prices are inclusive of GST as shown.', '1. Prices are exclusive of GST; GST is charged extra as shown.'))
 where key = 'pi_terms' and value #>> '{}' like '1. Prices are inclusive of GST as shown.%';
