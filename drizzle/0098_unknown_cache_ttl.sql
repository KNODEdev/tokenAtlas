-- NULL outside bounded valuations. The background producer fills affected facts and their sums.
ALTER TABLE usage_ledger_facts ADD COLUMN std_ttl_lower_usd INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_facts ADD COLUMN std_ttl_lower_nano INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_facts ADD COLUMN std_ttl_lower_femto INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_facts ADD COLUMN std_ttl_upper_usd INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_facts ADD COLUMN std_ttl_upper_nano INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_facts ADD COLUMN std_ttl_upper_femto INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_facts ADD COLUMN act_ttl_lower_usd INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_facts ADD COLUMN act_ttl_lower_nano INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_facts ADD COLUMN act_ttl_lower_femto INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_facts ADD COLUMN act_ttl_upper_usd INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_facts ADD COLUMN act_ttl_upper_nano INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_facts ADD COLUMN act_ttl_upper_femto INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_facts ADD COLUMN glb_ttl_lower_usd INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_facts ADD COLUMN glb_ttl_lower_nano INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_facts ADD COLUMN glb_ttl_lower_femto INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_facts ADD COLUMN glb_ttl_upper_usd INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_facts ADD COLUMN glb_ttl_upper_nano INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_facts ADD COLUMN glb_ttl_upper_femto INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_hours ADD COLUMN std_ttl_lower_usd INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_hours ADD COLUMN std_ttl_lower_nano INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_hours ADD COLUMN std_ttl_lower_femto INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_hours ADD COLUMN std_ttl_upper_usd INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_hours ADD COLUMN std_ttl_upper_nano INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_hours ADD COLUMN std_ttl_upper_femto INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_hours ADD COLUMN act_ttl_lower_usd INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_hours ADD COLUMN act_ttl_lower_nano INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_hours ADD COLUMN act_ttl_lower_femto INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_hours ADD COLUMN act_ttl_upper_usd INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_hours ADD COLUMN act_ttl_upper_nano INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_hours ADD COLUMN act_ttl_upper_femto INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_hours ADD COLUMN glb_ttl_lower_usd INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_hours ADD COLUMN glb_ttl_lower_nano INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_hours ADD COLUMN glb_ttl_lower_femto INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_hours ADD COLUMN glb_ttl_upper_usd INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_hours ADD COLUMN glb_ttl_upper_nano INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_hours ADD COLUMN glb_ttl_upper_femto INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_day_reasons ADD COLUMN ttl_lower_usd INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_day_reasons ADD COLUMN ttl_lower_nano INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_day_reasons ADD COLUMN ttl_lower_femto INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_day_reasons ADD COLUMN ttl_upper_usd INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_day_reasons ADD COLUMN ttl_upper_nano INTEGER;
--> statement-breakpoint
ALTER TABLE usage_ledger_day_reasons ADD COLUMN ttl_upper_femto INTEGER;
--> statement-breakpoint
CREATE INDEX usage_ledger_unknown_writes ON usage_ledger_facts(provider, row_id) WHERE q_write_unknown>0;
