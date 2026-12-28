-- P1c seller compliance knowledge base read-only analytics views.
--
-- Apply as ofbiz/owner after OFBiz has created the CarpaiCompliance* tables:
--   psql "postgresql://ofbiz:ofbiz@127.0.0.1:5432/ofbiz" -f 60-seller-compliance.sql
--
-- Only these views are granted to carpai_ro (and carpai-desk read-only consumers);
-- base tables in public stay unreadable.

CREATE OR REPLACE VIEW analytics.v_seller_compliance_rule AS
SELECT r.rule_id,
       r.rule_key,
       r.rule_code,
       r.version,
       r.category_code,
       r.market_code,
       r.rule_type_id,
       r.title,
       r.requirement,
       r.required_evidence,
       r.mandatory_flag,
       r.estimated_cost,
       r.cost_currency_uom_id,
       r.cost_note,
       r.effective_from,
       r.effective_to,
       r.source_url,
       r.source_excerpt,
       r.source_retrieved_date,
       r.status_id,
       r.reviewed_by,
       r.reviewed_at,
       r.review_note,
       r.supersedes_rule_id,
       r.created_by_user_login,
       r.created_date,
       r.last_updated,
       r.note
  FROM public.carpai_compliance_rule r;

CREATE OR REPLACE VIEW analytics.v_seller_compliance_evidence AS
SELECT e.evidence_id,
       e.evidence_key,
       e.rule_id,
       e.rule_code,
       e.product_id,
       e.category_code,
       e.market_code,
       e.evidence_type,
       e.evidence_ref,
       e.status_id,
       e.submitted_by,
       e.submitted_at,
       e.note,
       e.created_date,
       e.last_updated
  FROM public.carpai_compliance_evidence e;

CREATE OR REPLACE VIEW analytics.v_seller_compliance_gate_check AS
SELECT g.check_id,
       g.check_key,
       g.channel_id,
       g.listing_id,
       g.product_id,
       g.category_code,
       g.market_code,
       g.channel_code,
       g.result,
       g.summary,
       g.details,
       g.checked_by,
       g.checked_at,
       g.created_date
  FROM public.carpai_compliance_gate_check g;

GRANT SELECT ON analytics.v_seller_compliance_rule TO carpai_ro;
GRANT SELECT ON analytics.v_seller_compliance_evidence TO carpai_ro;
GRANT SELECT ON analytics.v_seller_compliance_gate_check TO carpai_ro;
