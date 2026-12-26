-- Reverses 105. Empty the tax-documents and team-photos buckets in the dashboard first; buckets with files in them are left alone.
drop trigger if exists trg_ta_stock_alert on public.inventory_cloud;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = any (array[
    'ta_notify', 'ta_notify_role', 'ta_inbox', 'ta_inbox_read', 'ta_prefs', 'ta_device_save', 'ta_device_remove', 'staff_push_claim', 'staff_push_done', 'ta_stock_alert', 'ta_inventory', 'product_packs_public', 'ta_categories',
    'ta_week_start', 'ta_shift_warnings', 'ta_schedule', 'ta_shift_save', 'ta_shift_delete', 'ta_trade_request', 'ta_trade_accept', 'ta_trade_cancel', 'ta_trade_decide', 'ta_templates', 'ta_template_save', 'ta_template_apply', 'ta_template_delete',
    'ta_channel_ok', 'ta_feed_channels', 'ta_channel_save', 'ta_dm_open', 'ta_feed', 'ta_feed_post', 'ta_feed_action', 'ta_feed_mute', 'ta_block', 'ta_feed_reports', 'ta_photo_paths', 'ta_docs', 'ta_doc_add', 'ta_doc_remove', 'ta_doc_open', 'ta_doc_log',
    'ta_sales', 'ta_housekeeping', 'ta_digest_run', 'ta_account_delete', 'ta_retention_due']) loop
    execute format('drop function if exists %s cascade', f.sig);
  end loop;
end $$;
drop table if exists public.staff_devices, public.staff_prefs, public.staff_notifications, public.stock_alerts, public.shift_trades, public.shifts, public.shift_templates, public.feed_acks, public.feed_mutes, public.feed_blocks,
  public.feed_reports, public.feed_audit, public.feed_posts, public.feed_channels, public.tax_document_access, public.tax_documents, public.daily_sales_summary;
delete from storage.buckets b where b.id in ('tax-documents', 'team-photos') and not exists (select 1 from storage.objects o where o.bucket_id = b.id);
