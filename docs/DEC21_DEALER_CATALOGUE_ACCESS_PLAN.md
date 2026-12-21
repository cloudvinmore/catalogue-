# Per-dealer catalogue access (brands → categories → price limit → models → colours)

Plan written 2026-12-21 (Opus, planning only: no app code or SQL was written in this session). Executed by Sonnet in three runs,
each ending at a verification gate. Cloud-first: **never** start `dev:local`, `local:reset`, `local:smoke` or PGlite. No new npm
dependency. Do not touch `docs/qa/*` or production data from a session.

---

## 0. What exists today (audit summary)

**The two dealer views are the whole access check.** `public.dealer_products` / `public.dealer_variants` (031, redefined last in
**043 `>>> 043:access`**) are `security_invoker = false, security_barrier = true`, select-only for `authenticated`. Their rows come from
`app.dealer_price_rule()` (registered session, usable dealer login, ACTIVE firm) joined to `products` on `brand = any(allowed_brands)`,
published + active, and `coalesce(dealer_catalogue_rules.is_visible, true)`. Team logins (`dealer_staff`) reach the same firm row through
`profiles.dealer_org_id`, so they inherit everything the firm gets.

**Every dealer product read goes through those views** (verified by grep of `src/` and every migration after 031):

| # | Dealer surface | Code path | Reads |
|---|---|---|---|
| 1 | Catalogue grid + "Show more" | `catalogue/page.tsx`, `catalogue/actions.ts` → `listDealerCatalogue` | `dealer_products`, `dealer_variants` |
| 2 | Category chips (catalogue + Home) | `dealerCategories` | `dealer_products.categories` |
| 3 | Home brand portals / counts | `dealerBrandCounts` | `dealer_products` (count) |
| 4 | Home "New arrivals" rail | `listDealerCatalogue(viewer, {limit: 10})` | views |
| 5 | Product page `/dealer/products/[id]` | `getDealerProduct` | views |
| 6 | QR / sticker `/dealer/p/[sku]` (and staff `/p/<SKU>` redirect) | `resolveDealerSku` → `getDealerProduct` | `dealer_variants.variant_sku`, then `dealer_products.sku_code` |
| 7 | Scanner typed search + closest matches | `/api/dealer/search` → `searchDealerProducts`, `closestDealerProductIds` (2-min pool, re-read by id through the view) | views |
| 8 | Cart rows | `dealerCartDetails` → `dealerLineDetails` | views |
| 9 | Cart send (WhatsApp enquiry) | `sendDealerEnquiry` → `dealerOutOfStockIds` → RPC `log_dealer_enquiry` (032) | views (RPC re-validates every line against both views) |
| 10 | Share photos | `dealerEnquiryPhotos` → `dealerLinePhotos` | `dealer_variants` |
| 11 | Lookbook PDF | `/api/dealer/lookbook-pdf` → `loadDealerLookbookProducts` | views |
| 12 | Complaint picker | `complaint-form.tsx` → `/api/dealer/search` (#7); `?product=` → `dealerProductBriefs` | views; RPC `dealer_submit_complaint` (044) re-checks both views |
| 13 | Complaint list / detail product name + thumb | `dealerProductBriefs` | views, fallback `dealer_complaints.product_text` |
| 14 | Price presence probe | `viewer.ts build()` (`price_label` limit 1) | `dealer_products` |
| 15 | Recently viewed strip | `RecentlyViewed` (localStorage: id, sku, name, brand) | **nothing**: filtered by brand only |
| 16 | Home hero | `getDealerHero` → `dealerHeroPick(org.allowed_brands)` | banners (no product read) |

**Bypass checks that pass today**: `products_public` / `product_variants_public` (018) require `app.is_internal()`; `catalogue_categories`
and `search_products_fuzzy` are `security invoker` over `products_public`; `products`, `products_mrp`, `product_variants` need staff
permissions; `product-images` is internal only (dealer photos are signed by the service role ONLY for paths the views returned,
`lib/dealer/media.ts`); `dealer_orgs` has no dealer policy (030 dropped `dealer_orgs_member_select`), only `dealer_orgs_admin_all` for the
owner; `dealer_catalogue_rules` lost its dealer policy in 031. So a filter added **inside the two views** covers rows 1-14 at once,
including the two write RPCs, PostgREST, search, QR and the complaint picker.

**Three soft leaks the filter alone would leave** (fixed in Run 2):
- **#15 Recently viewed**: a product hidden after it was viewed still shows its name tile (from localStorage) and its link lands on
  "not found". That tells the dealer something was taken away.
- **#8 Cart**: a line whose product or chosen colour is now hidden returns `null` / a missing colour from `dealerLineDetails` but is not
  flagged, so Send is enabled and the RPC refuses with "A colour is not in your catalogue".
- **#13 Complaints**: an old complaint on a product that becomes hidden loses its product name (the brief is null and `product_text` is
  null for picked products).
- Plus **brand-level hints**: Home portals ("VESLA · 0 designs"), the catalogue brand pills, the Home partner line, Account "Brands" and
  the Home hero all read `org.allowed_brands`, so a brand whose every model is filtered out would still be advertised.

**Staff-side ceilings to respect**: approvers are `app.can_approve_dealers()` = owner, or a manager with `manage_customers`. Such a
manager may lack `view_dp` (and, in principle, `view_mrp`). Rule 1 of CLAUDE.md applies to the configuration screen too: no `dp_price`
(or `price_delta`, or a DP-derived count oracle) may reach someone without `view_dp`.

**Existing approval sequencing**: `decideDealer` (`admin/dealers/actions.ts`) calls `admin_set_dealer_pricing` first, then
`admin_decide_dealer` (049 body, 7 args). Brands are set only by `admin_decide_dealer`; nothing changes brands after approval today.

---

## 1. Decisions (read these first)

1. **Rules live on `dealer_orgs`** (typed columns, defaults = today's behaviour). Dealers have no read path to `dealer_orgs`; the views
   read it as their owner. No new table.
2. **One predicate, in Postgres**: two pure `immutable` SQL functions (`app.dealer_product_in_scope`, `app.dealer_variant_in_scope`) used by
   both views, the approver count helper and the self-test. A TypeScript twin (`src/lib/dealer/catalogue-access.ts`) drives the live preview;
   a pure check script keeps them in step (same case table as the SQL check row).
3. **"Every price a dealer sees is inside the limit"**: with a min / max set, the product's base price (on the chosen basis) must be inside
   the range, and each colour is visible only when base + `price_delta` is inside it. A product with active colours but none left visible
   is hidden. A product with **no** active colours keeps today's behaviour (visible), so nothing existing disappears.
4. **The basis is not the displayed price.** `MRP` compares `mrp_price`, `DP` compares `dp_price`. A MARKUP dealer may see a figure above
   the cap; that is intended and documented on the screen ("Compared with MRP" / "Compared with dealer price").
5. **Price-limit visibility follows the caller's flags**: setting, changing, clearing or even reading an MRP-basis limit needs `view_mrp`;
   a DP-basis limit needs `view_dp`. A caller without the flag sees "A price limit applies (set by someone with price access)", cannot
   change it, and every count they see (client preview AND the server's zero-visible guard) is computed **without** that limit, so no count
   can be used as an oracle for hidden prices.
6. **Approval stays one tap by default.** Default rules are not even sent. The access RPC is called (before `admin_decide_dealer`, like
   pricing) only when the draft differs from what is stored. Rules on a PENDING firm are invisible to everyone (views need ACTIVE).
7. **Brands become editable after approval** through the same RPC (Manage → Catalogue access). `admin_decide_dealer` is unchanged.
8. **Salesperson instant approval (043) is unchanged**: no picker, firm keeps default rules (`app.can_approve_dealers()` gates the new RPCs).
9. **Legacy `dealer_catalogue_rules`** stays joined in the views (owner-only table, no UI, normally empty). Not migrated, not removed.
10. **Complaint product names are snapshotted** into `dealer_complaints.product_text` at insert (trigger) plus a one-time backfill of rows
    where it is null. Every reader already does `coalesce(p.name, c.product_text)`. *(Open decision for the owner: the backfill updates
    existing complaint rows; it only fills a null column with that product's own name. Default: include it.)*
11. **What a dealer can learn**: nothing new. No column on the views changes (still 18 / 11 columns), no error message is new ("A product
    is not in your catalogue" / "not found" are the same words as for an unassigned brand), and the one new dealer RPC returns an opaque
    per-firm stamp plus the brands that have at least one visible model.

---

## 2. Migration `055_dealer_catalogue_access_rules.sql`

Idempotent, one query, run after 054. `>>> 055:schema` mirrored verbatim at the end of `001_initial_schema.sql`, `>>> 055:access` at the end
of `002_rls_policies.sql`; `npm run cloud:sql` fails on any drift. Load the `supabase-postgres-best-practices` skill before writing it.

**Re-run rule** (add to the header and CLAUDE.md): run 055 again after re-running **002, 030, 031, 033, 043 or 044** (they restore the older
views, `admin_list_dealers` or the complaint insert path). Safe before or after deploying the matching code: older code ignores the new
columns and RPCs; newer code treats a missing RPC (`PGRST202`) as "defaults / not set up yet".

### 2.1 `>>> 055:schema`

```sql
-- Columns: defaults = every product in allowed_brands (today's behaviour).
alter table public.dealer_orgs
  add column if not exists allowed_categories          text[],                          -- null = all categories
  add column if not exists product_filter_mode         text not null default 'EXCLUDE',
  add column if not exists hidden_product_ids          uuid[] not null default '{}',
  add column if not exists allowed_product_ids         uuid[] not null default '{}',
  add column if not exists hidden_variant_ids          uuid[] not null default '{}',
  add column if not exists min_price                   numeric(12,2),
  add column if not exists max_price                   numeric(12,2),
  add column if not exists price_filter_basis          text not null default 'MRP',
  add column if not exists catalogue_access_updated_at timestamptz,
  add column if not exists catalogue_access_updated_by uuid references public.profiles(id) on delete set null;
create index if not exists dealer_orgs_access_updated_by_idx on public.dealer_orgs(catalogue_access_updated_by);

-- Named checks, dropped and re-added so a re-run is clean.
alter table public.dealer_orgs drop constraint if exists dealer_orgs_filter_mode_check;
alter table public.dealer_orgs add  constraint dealer_orgs_filter_mode_check check (product_filter_mode in ('EXCLUDE','INCLUDE'));
alter table public.dealer_orgs drop constraint if exists dealer_orgs_price_basis_check;
alter table public.dealer_orgs add  constraint dealer_orgs_price_basis_check check (price_filter_basis in ('MRP','DP'));
alter table public.dealer_orgs drop constraint if exists dealer_orgs_price_range_check;
alter table public.dealer_orgs add  constraint dealer_orgs_price_range_check check (
  (min_price is null or min_price > 0) and (max_price is null or max_price > 0)
  and (min_price is null or max_price is null or min_price <= max_price));
alter table public.dealer_orgs drop constraint if exists dealer_orgs_access_lists_check;
alter table public.dealer_orgs add  constraint dealer_orgs_access_lists_check check (
  (allowed_categories is null or (cardinality(allowed_categories) between 1 and 100 and array_position(allowed_categories, null) is null))
  and cardinality(hidden_product_ids) <= 2000 and array_position(hidden_product_ids, null) is null
  and cardinality(allowed_product_ids) <= 2000 and array_position(allowed_product_ids, null) is null
  and cardinality(hidden_variant_ids) <= 5000 and array_position(hidden_variant_ids, null) is null);

-- Pure predicates (no table access): used by the views, the count helper and the self-test. Keep the TS twin in step.
create or replace function app.catalogue_price_ok(p_price numeric, p_min numeric, p_max numeric) returns boolean
language sql immutable parallel safe set search_path = '' as $$
  select (p_min is null and p_max is null)
      or (p_price is not null and (p_min is null or p_price >= p_min) and (p_max is null or p_price <= p_max))
$$;

create or replace function app.dealer_product_in_scope(
  p_product uuid, p_categories text[], p_mrp numeric, p_dp numeric,
  a_categories text[], a_mode text, a_hidden uuid[], a_allowed uuid[], a_min numeric, a_max numeric, a_basis text
) returns boolean
language sql immutable parallel safe set search_path = '' as $$
  select (a_categories is null or coalesce(p_categories, '{}') && a_categories)
     and (case when a_mode = 'INCLUDE' then p_product = any(coalesce(a_allowed, '{}'))
               else not (p_product = any(coalesce(a_hidden, '{}'))) end)
     and app.catalogue_price_ok(case when a_basis = 'DP' then p_dp else p_mrp end, a_min, a_max)
$$;

create or replace function app.dealer_variant_in_scope(
  p_variant uuid, p_delta numeric, p_mrp numeric, p_dp numeric,
  a_hidden_variants uuid[], a_min numeric, a_max numeric, a_basis text
) returns boolean
language sql immutable parallel safe set search_path = '' as $$
  select not (p_variant = any(coalesce(a_hidden_variants, '{}')))
     and app.catalogue_price_ok((case when a_basis = 'DP' then p_dp else p_mrp end) + coalesce(p_delta, 0), a_min, a_max)
$$;

-- Approver-side count (reads prices: never executable by authenticated, see access block).
create or replace function app.catalogue_access_count(
  a_brands public.brand_pool[], a_categories text[], a_mode text, a_hidden uuid[], a_allowed uuid[],
  a_hidden_variants uuid[], a_min numeric, a_max numeric, a_basis text
) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int
    from public.products p
   where p.is_active and p.publish_status::text = 'PUBLISHED' and p.brand = any(a_brands)
     and app.dealer_product_in_scope(p.id, p.categories, p.mrp_price, p.dp_price,
                                     a_categories, a_mode, a_hidden, a_allowed, a_min, a_max, a_basis)
     and (not exists (select 1 from public.product_variants v where v.product_id = p.id and v.is_active)
          or exists (select 1 from public.product_variants v where v.product_id = p.id and v.is_active
                       and app.dealer_variant_in_scope(v.id, v.price_delta, p.mrp_price, p.dp_price,
                                                       a_hidden_variants, a_min, a_max, a_basis)))
$$;
```

**`public.admin_set_dealer_catalogue_access(p_org uuid, p_access jsonb) returns void`** (plpgsql, security definer, `search_path = ''`):

1. `if not coalesce(app.can_approve_dealers(), false)` → `42501 'You cannot manage dealers'`.
2. `p_access` must be a JSON object whose keys are a subset of `brands, categories, mode, hidden_product_ids, allowed_product_ids,
   hidden_variant_ids, price` → else `22023 'Bad catalogue access'`.
3. `select … from dealer_orgs where id = p_org and dealer_code is not null and status <> 'REVOKED' for update` → else
   `22023 'That dealer is not open for changes'`.
4. **brands** (required): `jsonb_array_elements_text`, each `= any(enum_range(null::public.brand_pool)::text[])` (compare as text BEFORE
   casting: no 22P02), distinct, ≥ 1 → else `22023 'Choose at least one brand'`.
5. **categories**: JSON `null` → `null`; an array → `btrim`, drop empties, distinct, each ≤ 60 chars, 1 to 100 → else
   `22023 'Choose at least one category, or All categories'`.
6. **mode**: `'EXCLUDE'` (default when absent) or `'INCLUDE'`.
7. **id lists**: each element must match the UUID regex before `::uuid`; keep only ids that exist (`products` / `product_variants`),
   distinct; caps 2000 / 2000 / 5000 → else `22023 'Too many models selected'`.
8. **price** (`p_access ? 'price'`): absent = keep stored values untouched. Present:
   - If a bound is stored and the caller lacks the flag for the **stored** basis (`DP` → `view_dp`, `MRP` → `view_mrp`) →
     `42501 'A price limit set by someone with price access applies. Ask the owner to change it'`.
   - JSON `null` = clear (min/max null, basis back to `MRP`).
   - Object `{basis, min, max}`: basis `MRP|DP`; caller needs the flag for the **new** basis (`DP` without `view_dp` →
     `42501 'Only someone with dealer price access can limit by dealer price'`); `min` / `max` each null or a string/number matching
     `^\d{1,10}(\.\d{1,2})?$`, > 0, `min <= max`, at least one bound.
9. **Zero-visible guard**, only when the rule is not the default (categories, INCLUDE, any list or any bound): compute
   `app.catalogue_access_count(...)` passing the bounds ONLY when the caller holds the flag for the effective basis (else null bounds).
   `0` → `P0001 'No model would be visible to this dealer. Widen the filter'`. (A caller without the flag can therefore save a rule that the
   hidden limit empties; their screen says a limit they cannot see also applies. That is the price of never giving them an oracle.)
10. `update dealer_orgs set allowed_brands, allowed_categories, product_filter_mode, hidden_product_ids, allowed_product_ids,
    hidden_variant_ids, min_price, max_price, price_filter_basis, catalogue_access_updated_at = now(), catalogue_access_updated_by = auth.uid()`.
    No session is ended: the views apply the change on the dealer's next request.

**`public.admin_list_dealers()`**: the **031 body verbatim** plus one key per dealer:

```sql
'catalogue_access', jsonb_build_object(
  'categories', to_jsonb(o.allowed_categories),
  'mode', o.product_filter_mode,
  'hidden_product_ids', to_jsonb(o.hidden_product_ids),
  'allowed_product_ids', to_jsonb(o.allowed_product_ids),
  'hidden_variant_ids', to_jsonb(o.hidden_variant_ids),
  'price', case
    when o.min_price is null and o.max_price is null then null
    when coalesce(case o.price_filter_basis when 'DP' then app.has_permission('view_dp') else app.has_permission('view_mrp') end, false)
      then jsonb_build_object('basis', o.price_filter_basis, 'min', o.min_price, 'max', o.max_price)
    else jsonb_build_object('locked', true)
  end,
  'updated_at', o.catalogue_access_updated_at)
```

**`public.admin_dealer_catalogue_index() returns jsonb`** (plpgsql, stable, security definer): `can_approve_dealers()` or `42501`. Returns
`{ can: {mrp, dp}, products: [...] }` for every active published product, ordered by name:
`id, sku_code, name, brand, categories, availability (specs->>'availability'), hero_path` (hero variant's first image, else the first
active variant with an image), `mrp_price` **only when `view_mrp`**, `dp_price` **only when `view_dp`**, and `variants: [{id, variant_sku,
color_name, color_hex, price_delta (only when view_mrp)}]` (active only, hero first then SKU). Built with `jsonb_strip_nulls` so a missing
price is an absent key, never `null`.

**`public.my_dealer_catalogue_shape() returns jsonb`** (sql, stable, security definer; the only new dealer-callable function):

```sql
select jsonb_build_object(
  'stamp',  left(md5(o.id::text || ':' || coalesce(o.catalogue_access_updated_at::text, '') || ':' || array_to_string(o.allowed_brands, ',')), 12),
  'brands', coalesce((select jsonb_agg(distinct d.brand) from public.dealer_products d), '[]'::jsonb))
  from public.dealer_orgs o
 where o.id = app.dealer_org_id() and app.session_ok() and app.role()::text in ('dealer_owner','dealer_staff')
```

The stamp is salted by the firm id (two unfiltered firms never share it, so it says nothing about filters) and only feeds the catalogue's
"Show more" scope hash. `brands` = brands with at least one visible model (the view applies every rule).

**Complaint product name snapshot:**

```sql
create or replace function app.dealer_complaint_product_name() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.product_id is not null and new.product_text is null then
    select left(p.name, 200) into new.product_text from public.products p where p.id = new.product_id;
  end if;
  return new;
end $$;
drop trigger if exists dealer_complaints_aa_product_name on public.dealer_complaints;
create trigger dealer_complaints_aa_product_name before insert on public.dealer_complaints
  for each row execute function app.dealer_complaint_product_name();
-- One-time fill (idempotent: only rows still null). The only trigger on dealer_complaints updates is `after update of status`.
update public.dealer_complaints c set product_text = left(p.name, 200)
  from public.products p where p.id = c.product_id and c.product_text is null;
```

Covers `dealer_submit_complaint` (044) and `sales_register_complaint` (046) without redefining either.

### 2.2 `>>> 055:access`

```sql
-- The 043 views, same 18 / 11 columns in the same order (create or replace stays valid), plus the firm's rules.
create or replace view public.dealer_products with (security_invoker = false, security_barrier = true) as
  select <the 043 column list, unchanged>
    from app.dealer_price_rule() r
    join public.dealer_orgs o on o.id = r.org_id
    join public.products p on p.brand = any(r.brands)
    left join public.dealer_catalogue_rules c on c.dealer_org_id = r.org_id and c.product_id = p.id
   where p.is_active and p.publish_status = 'PUBLISHED' and coalesce(c.is_visible, true)
     and app.dealer_product_in_scope(p.id, p.categories, p.mrp_price, p.dp_price,
           o.allowed_categories, o.product_filter_mode, o.hidden_product_ids, o.allowed_product_ids,
           o.min_price, o.max_price, o.price_filter_basis)
     and (not exists (select 1 from public.product_variants v0 where v0.product_id = p.id and v0.is_active)
          or exists (select 1 from public.product_variants v1 where v1.product_id = p.id and v1.is_active
                       and app.dealer_variant_in_scope(v1.id, v1.price_delta, p.mrp_price, p.dp_price,
                             o.hidden_variant_ids, o.min_price, o.max_price, o.price_filter_basis)));

create or replace view public.dealer_variants with (security_invoker = false, security_barrier = true) as
  select <the 043 column list, unchanged>
    from app.dealer_price_rule() r
    join public.dealer_orgs o on o.id = r.org_id
    join public.products p on p.brand = any(r.brands)
    join public.product_variants v on v.product_id = p.id
    left join public.dealer_catalogue_rules c on c.dealer_org_id = r.org_id and c.product_id = p.id
   where v.is_active and p.is_active and p.publish_status = 'PUBLISHED' and coalesce(c.is_visible, true)
     and app.dealer_product_in_scope(<same args>)
     and app.dealer_variant_in_scope(v.id, v.price_delta, p.mrp_price, p.dp_price,
           o.hidden_variant_ids, o.min_price, o.max_price, o.price_filter_basis);

revoke all on public.dealer_products, public.dealer_variants from public, anon, authenticated;
grant select on public.dealer_products, public.dealer_variants to authenticated;

-- Functions called by a view are checked against the VIEW'S USER: the pure predicates stay executable (no data access).
revoke all on function app.catalogue_price_ok(numeric, numeric, numeric) from public, anon;
grant execute on function app.catalogue_price_ok(numeric, numeric, numeric) to authenticated, service_role;
revoke all on function app.dealer_product_in_scope(uuid, text[], numeric, numeric, text[], text, uuid[], uuid[], numeric, numeric, text) from public, anon;
grant execute on function app.dealer_product_in_scope(uuid, text[], numeric, numeric, text[], text, uuid[], uuid[], numeric, numeric, text) to authenticated, service_role;
revoke all on function app.dealer_variant_in_scope(uuid, numeric, numeric, numeric, uuid[], numeric, numeric, text) from public, anon;
grant execute on function app.dealer_variant_in_scope(uuid, numeric, numeric, numeric, uuid[], numeric, numeric, text) to authenticated, service_role;
-- The count reads prices: only the definer RPC below may use it (a direct call would be a DP oracle).
revoke all on function app.catalogue_access_count(public.brand_pool[], text[], text, uuid[], uuid[], uuid[], numeric, numeric, text) from public, anon, authenticated;
revoke all on function app.dealer_complaint_product_name() from public, anon, authenticated;

revoke all on function public.admin_set_dealer_catalogue_access(uuid, jsonb) from public, anon;
grant execute on function public.admin_set_dealer_catalogue_access(uuid, jsonb) to authenticated;
revoke all on function public.admin_dealer_catalogue_index() from public, anon;
grant execute on function public.admin_dealer_catalogue_index() to authenticated;
revoke all on function public.admin_list_dealers() from public, anon;
grant execute on function public.admin_list_dealers() to authenticated;
revoke all on function public.my_dealer_catalogue_shape() from public, anon;
grant execute on function public.my_dealer_catalogue_shape() to authenticated;
```

Note for the executor: `revoke all on all functions in schema app … grant execute … to authenticated` (031) would re-grant the count
helper if 031 is re-run: that is one more reason 055 must be re-run after 031.

### 2.3 Check row (end of 055, one `select`)

| Column | Expect |
|---|---|
| `access_columns_expect_10` | count of the ten new `dealer_orgs` columns in `information_schema.columns` |
| `access_checks_expect_4` | the four named constraints in `pg_constraint` |
| `firms_with_custom_rules` | informational (0 on first run) |
| `dealer_products_columns_expect_18`, `dealer_variants_columns_expect_11` | column counts unchanged |
| `hidden_price_columns_expect_0` | the 031/043 regex `(dp|mrp|markup|delta|rate)` over both views |
| `access_columns_in_views_expect_0` | `(categor(y|ies)_|filter|basis|hidden|allowed_|min_price|max_price)` over both views |
| `dealer_views_writable_expect_false` | as in 043 |
| `count_helper_callable_expect_false` | `has_function_privilege('authenticated', 'app.catalogue_access_count(...)', 'execute')` |
| `anon_can_call_expect_false` | anon on the four public functions, OR-ed |
| `writers_gated_expect_2` | `prosrc like '%can_approve_dealers%'` for `admin_set_dealer_catalogue_access` and `admin_dealer_catalogue_index` |
| `defaults_allow_expect_true` | `app.dealer_product_in_scope(gen_random_uuid(), '{Sofa}', 20000, 15000, null, 'EXCLUDE', '{}', '{}', null, null, 'MRP')` |
| `each_rule_refuses_expect_false` | OR of: category mismatch (`'{Bed}'`), INCLUDE with empty list, product in hidden list, MRP 30000 > max 25000, DP basis 15000 < min 16000, colour in hidden list, colour +6000 delta over max 25000 on MRP 20000 |
| `rules_allow_expect_true` | AND of: category overlap, INCLUDE with the id listed, DP basis 15000 ≤ max 25000 while MRP is 30000, colour delta −1000 inside range |
| `complaint_snapshot_trigger_expect_1` | `pg_trigger` row for `dealer_complaints_aa_product_name` |

The same literal cases go into `scripts/check-catalogue-access.ts` (Run 2) so SQL and TS are proven against one table.

### 2.4 `npm run cloud:sql`, docs

Regenerate `supabase/cloud_setup/`. Add a "Dealer catalogue access (055)" section to `docs/DB_SCHEMA.md` (columns, four functions,
views' new predicate, trigger, who may call what). The user pastes 055 in the Cloud SQL Editor; never run it from a session.

---

## 3. App design

### 3.1 Pure model: `src/lib/dealer/catalogue-access.ts` (client-safe, no React)

```ts
export type PriceBasis = 'MRP' | 'DP';
export type FilterMode = 'EXCLUDE' | 'INCLUDE';
export type PriceLimit = { basis: PriceBasis; min: number | null; max: number | null };
/** As admin_list_dealers returns it: `price` null = no limit, `{ locked: true }` = a limit this person may not see. */
export type CatalogueAccess = {
  categories: string[] | null; mode: FilterMode;
  hidden_product_ids: string[]; allowed_product_ids: string[]; hidden_variant_ids: string[];
  price: PriceLimit | { locked: true } | null; updated_at: string | null;
};
export type AccessDraft = Omit<CatalogueAccess, 'updated_at'> & { brands: Brand[] };
export type IndexVariant = { id: string; variant_sku: string; color_name: string; color_hex?: string; price_delta?: number };
export type IndexProduct = { id: string; sku_code: string; name: string; brand: Brand; categories: string[]; availability?: string;
  heroUrl: string | null; mrp_price?: number; dp_price?: number; variants: IndexVariant[] };
export type CatalogueIndex = { can: { mrp: boolean; dp: boolean }; products: IndexProduct[] };
```

Functions (all pure, mirrored 1:1 on the SQL predicates):
`DEFAULT_ACCESS`, `accessFromRecord(record)` (old firms / missing key → defaults), `isDefaultAccess(draft)`, `sameAccess(a, b)`,
`priceVisible(limit, can)`, `productInScope(p, draft, can)` and `variantInScope(v, p, draft, can)` (a locked or unreadable limit is
**ignored**, exactly like the server guard), `visibleSet(index, draft)` → `{ products: Set, variants: Set }`, `countByBrand`,
`countByCategory` (scoped to selected brands), `accessChips(draft)` (`VESLA`, `4 categories`, `≤ ₹25,000 MRP`, `2 hidden`,
`3 colours hidden`), `accessSummary(draft)` (Manage row text, no count), `accessTag(record)` (list row: `null` for default, else
`Custom · ≤ ₹25k` / `Custom filter`), `toRpcPayload(draft, stored)` (omits `price` when unchanged or locked), and the Zod
`catalogueAccessInput` (brands ≥ 1; categories null or 1..100 strings 1..60; mode; uuid arrays with the SQL caps; price `undefined | null |
{basis, min, max}` with positive, ≤ 99,99,99,999, min ≤ max, one bound at least). Money via `money.ts` / `en-IN`.

`scripts/check-catalogue-access.ts`: the §2.3 case table plus defaults-equal-today, INCLUDE bounded by brand/category/price, colour-only
hiding, all-colours-hidden hides the product, no-colour product stays, locked limit ignored, payload round-trip. `npx tsx`, no database.

### 3.2 Server

- **`src/lib/dealer/access-index.ts`** (server-only): `loadCatalogueAccessIndex(profile)` → `rpc('admin_dealer_catalogue_index')`, signs
  `hero_path`s through `signImagePaths` / `signed-url-cache` (one link per file), maps to `CatalogueIndex`, then
  `guardPricePayload(index, priceAccessFor(profile), 'catalogue access index')`. Key names stay `mrp_price` / `dp_price` / `price_delta`
  so the guard's regex catches a slip.
- **`admin/dealers/actions.ts`**:
  - `loadCatalogueIndex()`: `approver()` then the loader. Returns `{ ok: false, error: 'Run migration 055…' }` on `PGRST202`.
  - `setDealerCatalogueAccess(orgId, input)`: `approver()`, Zod, `write('admin_set_dealer_catalogue_access', { p_org, p_access })`.
  - `decideDealer`: `Decision` (approve branch) gains `access: catalogueAccessInput.optional()`. Order: pricing → access (only when given)
    → `admin_decide_dealer`. A refused access save stops the approval (same pattern as pricing).
  - `dbError` learns the 055 PGRST202 hint.
- **`DealerRecord`** (`lib/dealer/shared.ts`) gains `catalogue_access?: CatalogueAccess` (optional: older DB).

### 3.3 Dealer side (closing the soft leaks)

- **`viewer.ts`**: `build()` also calls `rpc('my_dealer_catalogue_shape')` in the same `Promise.all` (no added latency). `DealerViewer` gains
  `visibleBrands: Brand[]` (= allowed ∩ shape.brands, in `DEALER_BRANDS` order; on error or `PGRST202` fall back to `allowed_brands`) and
  `catalogueStamp: string` (`''` on error).
- **`catalogue.ts` `dealerListing`**: scope hash adds `viewer.catalogueStamp` and uses `visibleBrands`; `?brand=` is accepted only from
  `visibleBrands`.
- **Brands on screen** use `viewer.visibleBrands`, never `org.allowed_brands`: catalogue brand pills (`catalogue/page.tsx:27`), Home brand
  line / portals / single-brand view (`page.tsx:43`), Home hero (`hero.ts:20`), Account "Brands" row (`account/page.tsx:64`). Home portals
  also drop any brand whose `dealerBrandCounts` is 0.
- **Cart**: `DealerLineDetail` gains `unavailable: boolean` (product not in the view, or a chosen `variantId` not among its visible colours).
  `dealerLineDetails` returns `{ unavailable: true, … }` instead of `null`. `enquiry-list.tsx` treats it like out of stock: row tag
  "No longer available" + Remove, banner "Remove items that are no longer available", Send / Share disabled until gone. `sendDealerEnquiry`
  checks `dealerUnavailableLines` (fail closed) before `log_dealer_enquiry`: "Some items in your cart are no longer available. Remove them
  to send your enquiry." Same words for a discontinued product, so nothing hints at a filter.
- **Recently viewed**: new server action `dealerVisibleIds(ids)` (≤ 12 UUIDs, `authorizeDealerViewer`, `dealer_products` `in('id', …)`),
  and `RecentlyViewed` takes an optional `verify` prop: for `scope="dealer"` it renders nothing until the ids are confirmed, then only those.
  Staff scope is unchanged.
- **Complaints**: nothing in the app (the trigger + backfill keep the name). The picker and `?product=` already go through the views; the
  RPC re-checks. A typed product name is still allowed (existing behaviour) so a dealer can always complain about something they bought.
- **Unchanged on purpose**: `searchDealerProducts`, `closestDealerProductIds` (pool re-read through the view), `resolveDealerSku`,
  `getDealerProduct`, `dealerLinePhotos`, `loadDealerLookbookProducts`, the price probe. Their behaviour follows the view.
- **`scripts/dealer-api-probe.ts`**: add: `admin_set_dealer_catalogue_access`, `admin_dealer_catalogue_index` must error; `dealer_orgs`
  select returns 0 rows; `my_dealer_catalogue_shape` returns only `stamp` and `brands`.

### 3.4 Staff UI

**`FloatingDialog`** (`src/components/floating-dialog.tsx`):
- `DialogSize` adds `xl`: `w-[calc(100%-2rem)] max-w-4xl max-h-[calc(100dvh-2rem)]`.
- `mobileFullScreen?: boolean`: adds `data-full` and `max-sm:inset-0 max-sm:m-0 max-sm:h-dvh max-sm:max-h-none max-sm:w-screen
  max-sm:max-w-none max-sm:rounded-none max-sm:border-0`; the header gets `max-sm:pt-[calc(1.25rem+env(safe-area-inset-top))]` (the footer
  already pads the bottom inset). In `globals.css`, `.modal-dialog[data-full]` below 640px enters with a 24px rise and no scale (a sheet,
  not a pop); reduced motion keeps the fade. From `sm` up nothing changes (floating card, `shadow-modal`, 6px blur scrim).
- Update the docblock and CLAUDE.md "One overlay system" (sizes and the new prop).

**`src/components/dealer/catalogue-access-picker.tsx`** (`'use client'`; controlled; ~1 file plus small leaves):

```
<DealerCatalogueAccessPicker index draft onChange showBrands? />    // the four blocks
<AccessImpactBar index draft onReset />                              // for the dialog footer
<BrandPills index draft onChange />                                  // exported: Approve's Setup tab reuses it
useCatalogueIndex()                                                  // loads loadCatalogueIndex() once per page, module cache
```

- **Layout**: one column on phones; from `md` a two-column grid (`md:grid-cols-[minmax(0,17rem)_1fr]`): blocks 1-3 left (`md:sticky md:top-0`),
  models right. Section headings are plain `h3` sentence case (no numbering, no eyebrows).
- **Brands**: three tactile pills (`press-sm`, gliding `layoutId` fill) with `BrandWordmark` for VESLA / Wonderwud, "General" as text, and the
  model count under each. A selected brand with 0 visible models shows an inline note: "No VESLA model is visible with these filters."
- **Categories**: `All categories` chip + one chip per category of the selected brands with its live count, multi-select. Picking any chip
  leaves All; clearing the last returns to All (never an empty list).
- **Price limit**: rendered only when `index.can.mrp` (or a stored limit exists). Basis toggle `MRP` / `Dealer price` (DP only with
  `can.dp`), `Max price (₹)` with presets `No limit · ≤ ₹10,000 · ≤ ₹25,000 · ≤ ₹50,000`, optional `Min price (₹)` behind "Add a minimum".
  Inline check on blur (min ≤ max). Locked (`{locked:true}` or a DP limit without `can.dp`): one muted line "A price limit set by someone
  with price access also applies" and no inputs.
- **Models**: mode switch `All matching, hide some` (default) | `Only the models I pick`; under it one line of consequence ("New products
  appear automatically" / "New products stay hidden until you add them"). Search (`Name, SKU, colour or category`, `useDeferredValue`),
  filter pills `All · Hidden (N)` or `All · Selected (N)`. Rows: 40×40 photo (`loading="lazy"`, `object-[50%_82%]`), name, SKU (mono),
  brand dot, MRP (and DP when `can.dp`, `tabular-nums`), `OutOfStock` tag when relevant, and a switch "Visible" (EXCLUDE: off adds to
  hidden; INCLUDE: on adds to allowed). 50 rows then "Show 50 more" (egress: thumbnails are full product WebPs; only rendered rows load).
  A footnote: "N more are outside the brands, categories or price limit."
- **Colours**: per row a `Colours (N)` disclosure, closed by default; swatch pills toggle `hidden_variant_ids`; a colour outside the price
  limit is shown disabled ("Over the limit"). All colours off: the row reads "No colour left · this model is hidden".
- **Impact bar** (pinned in the dialog footer above the buttons, `aria-live="polite"`): `84 of 198 models visible` (when a limit is locked:
  `Up to 84 of 198 models visible`), the chips, and `Reset filters` (keeps brands, clears everything else). At 0: `danger` line "No model
  would be visible. Widen the filter." and the primary button disabled.
- Every control ≥ 44px; no horizontal overflow at 375px; semantic tokens only; `surface` / `tint` / `line`; photos are the only images.

**Approve dealer** (`ApproveDealerDialog`, used by `/admin/dealers` and `/pending` Dealers): `size="xl" mobileFullScreen`, `focusSelector={null}`.
A sticky segmented control at the top of the body: **Setup** | **Catalogue**.
- *Setup*: `BrandPills`, salesperson, price option, team logins, then one `SettingsRow` "Catalogue access" with value
  `All 198 models` / `84 of 198 models · ≤ ₹25,000` and a `Customise` affordance (chevron) that switches to Catalogue. Before the index
  loads the value reads "All models in the chosen brands".
- *Catalogue*: the picker with `showBrands={false}` and one line "Brands: VESLA, General" linking back to Setup.
- Footer: impact bar (only once the draft is not default, so the fast path stays clean) + Cancel / **Approve dealer**. Submit sends
  `access` only when `!sameAccess(draft, stored)`.
- The index starts loading when the dialog opens (not on page load).

**Manage dealer** (`dealer-manage.tsx`): in *Access & assignment*, replace the read-only "Brands & seats" info row with two rows:
"Catalogue access" (`accessSummary`, e.g. `VESLA · 4 categories · ≤ ₹25,000` or `All models · VESLA, General`) opening the new
`CatalogueAccessDialog`, and "Team logins" (`x of y used`, info row). `ManageActions` gains `catalogue: () => void`.
**`catalogue-access-dialog.tsx`** (`admin/dealers/`): `FloatingDialog size="xl" mobileFullScreen`, stacked over Manage as a sibling native
dialog (the screen owns it, like Pricing); full picker with brands; footer impact bar + Cancel / **Save access**; `busy` while saving;
on success `patch(d.id, { allowed_brands, catalogue_access })` optimistically and close. Revoked firms: no row.

**Dealer list row** (`dealers-view.tsx`): after the price option, a subtle tag from `accessTag(d)` (`Badge`, `tint`), shown only when not
default. Nothing else on the row changes.

---

## 4. Execution runs (Sonnet)

Each run starts by reading `CLAUDE.md`, this plan and the files it names, and ends with its gate. Commit per run only when the user asks.

### Run 1: migration 055 and docs (SQL only)

1. Load `supabase-postgres-best-practices`. Write `supabase/migrations/055_dealer_catalogue_access_rules.sql` exactly as §2 (copy the 043
   view column lists and the 031 `admin_list_dealers` body verbatim before adding to them).
2. Mirror `>>> 055:schema` at the end of `001_initial_schema.sql` and `>>> 055:access` at the end of `002_rls_policies.sql`, byte for byte.
3. `npm run cloud:sql`; it must pass the drift check. Update `docs/DB_SCHEMA.md` (§2.4) and add the SQL-order line to CLAUDE.md.
4. Extend `scripts/dealer-api-probe.ts` (§3.3 last bullet).

**Gate 1** (read the SQL slowly: there is no automatic SQL test):
- Every statement idempotent (`if not exists`, `drop … if exists`, `create or replace`); enum values compared as text; nothing needs
  ownership of `storage.*` / `auth.*`; `search_path = ''` and schema-qualified names everywhere.
- The two views keep the 043 columns in the same order; `p_access` is validated before any cast.
- `npm run typecheck` and `npm run lint` still pass (no TS change expected yet).
- Hand-off to the user: paste `055` (or the regenerated bundle) in the Cloud SQL Editor as ONE query; every `*_expect_*` column must match;
  then `npm run dealer:probe` with a test dealer must still reach nothing new.

### Run 2: model, server actions, dealer-side hardening (no new screens)

1. `src/lib/dealer/catalogue-access.ts` and `scripts/check-catalogue-access.ts` (§3.1); run it until green.
2. `src/lib/dealer/access-index.ts`, the three action changes, `DealerRecord.catalogue_access`, `dbError` (§3.2).
3. Dealer side (§3.3): viewer shape, scope stamp, `visibleBrands` in the four places, cart `unavailable` + send pre-check, Recently viewed
   `verify`, Home zero-count portals.

**Gate 2**:
- `npx tsx scripts/check-catalogue-access.ts`, `npm run typecheck`, `npm run lint` all pass.
- `rg "allowed_brands" "src/app/(dealer-app)" src/lib/dealer src/components/dealer` lists only `shared.ts`, `viewer.ts` and the scope /
  `?brand=` guard in `catalogue.ts`.
- `rg "from\('dealer_orgs'\)" src` finds nothing new on a dealer path.
- Manual Cloud check with `npm run dev` (user signs in; the session never enters credentials): an owner sets a test dealer (SQL Editor or
  the action) to `INCLUDE` with two products and a colour hidden, and the test dealer then sees exactly those on Home, catalogue, chips,
  search, a scanned sticker of a hidden SKU ("not in your catalogue"), `/dealer/products/<hidden id>` (not found), cart, lookbook and the
  complaint picker; reset to defaults restores everything.

### Run 3: overlay, picker, Approve / Manage UI

1. `FloatingDialog` `xl` + `mobileFullScreen` and the `.modal-dialog[data-full]` CSS (§3.4).
2. `catalogue-access-picker.tsx` (load `frontend-design` while building).
3. `ApproveDealerDialog` two tabs (both callers keep working; `/pending` passes nothing new), `CatalogueAccessDialog`, the Manage rows, the
   list tag.
4. Final passes: `web-design-guidelines` (a11y: switch labels "Show <name> to this dealer", live region, focus on tab change) and
   `unslop-ui` (no eyebrows, numbering, decorative badges; copy in sentence case).
5. Update CLAUDE.md (a "Dealer catalogue access (055)" section: rules, who may set the limit, the dealer-side surfaces, "a new dealer
   product read goes through the views"), the `FloatingDialog` notes, and `docs/TASKS.md` (`- [x]`).

**Gate 3**:
- `npm run typecheck`, `npm run lint`, `npm run build`.
- In the in-app browser against Cloud (owner signs in themself): `/admin/dealers` and `/pending?tab=dealers` at 375, 768 and 1280px:
  Approve opens full screen on 375 (safe-area padding, sticky tabs, pinned footer), floating at 768/1280; Customise switches tabs; the
  count moves instantly while typing; 0 visible disables Approve; Manage → Catalogue access stacks over Manage and saves; the list tag
  appears. No horizontal overflow, every control ≥ 44px.
- As a manager **without** `view_dp` (if one exists on Cloud): the index payload has no `dp_price` / no DP toggle; a DP limit set by the
  owner reads as locked and counts say "Up to". Check the network response, not just the screen.

---

## 5. Zero-bypass checklist (for the reviewer)

- [ ] Dealer REST: `dealer_products` / `dealer_variants` (any filter, `count=exact`, `in.(hidden ids)`), `dealer_orgs`, `products*`,
      `admin_*` RPCs, `app.*` (not exposed) → nothing outside the rule.
- [ ] Direct URL `/dealer/products/<hidden>` and `/dealer/p/<hidden SKU or hidden colour SKU>` → the same not-found as an unassigned brand.
- [ ] Search, closest matches, category chips, brand counts, new arrivals, lookbook, share photos, cart details, enquiry RPC, complaint
      picker, complaint RPC → all through the views.
- [ ] NO_PRICE dealer filtered by a DP max: payloads still carry no `price` key at all (`guardPricePayload` 'none').
- [ ] No dealer payload, error message, wording or count differs between "hidden by filter" and "not in your brands / discontinued".
- [ ] Recently viewed, cart and old complaints show nothing that reveals a removal.
- [ ] Staff without `view_dp`: no `dp_price` / `price_delta` in the index, no DP limit values in `admin_list_dealers`, no count computed
      with a limit they cannot see (client and server guard).
- [ ] `app.catalogue_access_count` not executable by `authenticated`.
- [ ] Existing firms unchanged: defaults reproduce the 043 view rows exactly (no-variant products stay visible).

## 6. Not in this plan

Per-team-login narrower rules (they inherit the firm's), an append-only change log of access edits (only `updated_at` / `updated_by` are
kept), migrating or dropping `dealer_catalogue_rules`, and restricting the staff complaint registration (`sales_register_complaint`) to the
firm's visible products (staff may register any product).
