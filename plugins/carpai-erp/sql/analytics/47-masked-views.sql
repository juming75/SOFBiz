-- ============================================================================
-- 47-masked-views.sql — 等保 S3：客户/联系人 L4 字段 masked 视图
-- 依据：docs/security/t6-data-masking-and-audit-plan.md §S3、t8 §3
-- 约束：视图不得暴露手机号/邮箱/地址原值；仅向 carpai_ro 授权 masked 视图。
-- 说明：本仓 OFBiz 无独立 email_address 表，邮箱存于 contact_mech.info_string
--       （contact_mech_type_id = 'EMAIL_ADDRESS'）；按 party 聚合输出掩码值。
-- 部署：在 ofbiz 库的 analytics schema 下执行（与 10-role/20-views/45-audit 同序）。
-- ============================================================================

CREATE OR REPLACE VIEW analytics.v_party_contact_masked AS
SELECT pcm.party_id,
       max(regexp_replace(tn.contact_number, '(\d{3})\d{4}(\d{4})', '\1****\2')) AS phone_masked,
       max(regexp_replace(cm.info_string, '^(.{2}).*(@.*)$', '\1***\2'))          AS email_masked,
       max(pa.city)                                                               AS city,
       max(pa.state_province_geo_id)                                              AS state_province_geo_id,
       max(pa.country_geo_id)                                                     AS country_geo_id
  FROM public.party_contact_mech pcm
  LEFT JOIN public.telecom_number tn ON tn.contact_mech_id = pcm.contact_mech_id
  LEFT JOIN public.contact_mech cm
         ON cm.contact_mech_id = pcm.contact_mech_id
        AND cm.contact_mech_type_id = 'EMAIL_ADDRESS'
  LEFT JOIN public.postal_address pa ON pa.contact_mech_id = pcm.contact_mech_id
 GROUP BY pcm.party_id;

COMMENT ON VIEW analytics.v_party_contact_masked IS
  '等保 S3 脱敏视图：仅暴露掩码手机号/邮箱与城市/省/国，不暴露 L4 原值';

GRANT SELECT ON analytics.v_party_contact_masked TO carpai_ro;
