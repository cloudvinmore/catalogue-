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
  ('pi_terms', to_jsonb('1. Prices are inclusive of GST as shown.
2. Goods once dispatched will be delivered as per the route-wise delivery schedule.
3. Advance discount applies only to the advance amount actually received.
4. Final billing adjustments, if any, will be made in the tax invoice.'::text))
on conflict (key) do nothing;
