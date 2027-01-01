package org.apache.carpai.bridge

import org.apache.ofbiz.entity.GenericValue

/**
 * D1 经销商模式：租户业态模式常量、枚举校验与无状态视图工具。
 *
 * 模式解析顺序见 CarpaiTenantServices.resolveTenantContext：
 * 平台管理员/系统调用放行 → UserLogin.partyId 档案 → 环境变量 CARPAI_TENANT_MODE → 内置 FACTORY 默认（向后兼容）。
 */
final class CarpaiTenantModeSupport {

    static final String MODE_FACTORY = 'FACTORY'
    static final String MODE_DEALER = 'DEALER'
    /** ONB-1 平台入驻卖家模式：由入驻审核通过后的开店编排写入档案；不等同于 DEALER 裁剪模式。 */
    static final String MODE_SELLER = 'SELLER'
    static final List<String> TENANT_MODES = [MODE_FACTORY, MODE_DEALER, MODE_SELLER].asImmutable()

    static final List<String> DEALER_DEPLOYMENTS = ['MULTI_TENANT', 'STANDALONE_TRIM', 'EXTERNAL_ERP'].asImmutable()

    /**
     * 已在服务端通过 ECA（bizac.xml → carpaiDealerDomainGuard）强制关闭的功能域。
     * MARKETING 当前仅由权限组/菜单层关闭，未登记 ECA，故不在此集合，避免过度声称。
     * QC/MES/直播/订单不在守卫口径（2027-01-01 评审登记，逐域防线见
     * contracts/mappings/dealer-tenant-mode.md §4.3）：QC=经销商保留域（IQC/OQC 挂
     * 开放域收货/发货 + 40312 角色闸门）；MES=auth=false 不入 userLogin 守卫体系
     * （实例级 API Key + 制造工单源头 ECA 拦截）；直播/订单=开放域。
     */
    static final List<String> ENFORCED_CLOSED_DOMAINS = ['MANUFACTURING', 'HUMANRES'].asImmutable()

    /** 守卫检查端点允许查询的全部功能域（含对经销商开放的域，用于前端导航/自检）。 */
    static final List<String> KNOWN_DOMAINS = (ENFORCED_CLOSED_DOMAINS + [
            'INVENTORY', 'PURCHASE', 'SALES', 'PRICING', 'AFTER_SALES', 'FINANCE',
            'CHANNEL', 'GROWTH', 'LIVE', 'CONTENT'
    ]).asImmutable()

    static final String ENV_TENANT_MODE = 'CARPAI_TENANT_MODE'
    static final String AUDIT_EVENT_DENY = 'DLR_DOMAIN_DENY'
    static final String AUDIT_EVENT_UPSERT = 'TENANT_UPSERT'
    static final String PLATFORM_ADMIN_GROUP = 'FULLADMIN'

    private CarpaiTenantModeSupport() {
    }

    static String trimToNull(Object value) {
        if (value == null) {
            return null
        }
        String text = value.toString().trim()
        return text.isEmpty() ? null : text
    }

    static String normalizeMode(Object value) {
        String mode = trimToNull(value)?.toUpperCase(Locale.ROOT)
        return TENANT_MODES.contains(mode) ? mode : null
    }

    static String normalizeDeployment(Object value) {
        String deployment = trimToNull(value)?.toUpperCase(Locale.ROOT)
        return DEALER_DEPLOYMENTS.contains(deployment) ? deployment : null
    }

    static String normalizeDomain(Object value) {
        return trimToNull(value)?.toUpperCase(Locale.ROOT)
    }

    static boolean isClosedDomain(String domain) {
        return domain != null && ENFORCED_CLOSED_DOMAINS.contains(domain)
    }

    /**
     * 租户档案写入校验。返回错误消息列表（空列表表示通过），由服务层转为 42254。
     */
    static List<String> validateProfileBody(Map body) {
        List<String> errors = []
        String partyId = trimToNull(body?.partyId)
        if (partyId == null) {
            errors.add('partyId 不能为空')
        } else if (partyId.length() > 20) {
            errors.add('partyId 长度不能超过 20 字符')
        }
        String mode = normalizeMode(body?.tenantMode)
        if (mode == null) {
            errors.add("tenantMode 必须是 ${TENANT_MODES.join('/')} 之一")
        }
        String deployment = normalizeDeployment(body?.dealerDeployment)
        if (mode == MODE_DEALER && deployment == null) {
            errors.add("DEALER 模式必须提供合法 dealerDeployment：${DEALER_DEPLOYMENTS.join('/')}")
        }
        if (body?.dealerDeployment != null && trimToNull(body.dealerDeployment) != null && deployment == null) {
            errors.add("dealerDeployment 必须是 ${DEALER_DEPLOYMENTS.join('/')} 之一")
        }
        String vendor = trimToNull(body?.externalErpVendor)
        if (vendor != null && vendor.length() > 60) {
            errors.add('externalErpVendor 长度不能超过 60 字符')
        }
        String statusId = trimToNull(body?.statusId)?.toUpperCase(Locale.ROOT)
        if (statusId != null && !['ACTIVE', 'DISABLED'].contains(statusId)) {
            errors.add('statusId 必须是 ACTIVE/DISABLED')
        }
        return errors
    }

    static Map profileView(GenericValue profile) {
        return [
                tenantProfileId: profile.getString('tenantProfileId'),
                partyId: profile.getString('partyId'),
                tenantMode: profile.getString('tenantMode'),
                dealerDeployment: profile.getString('dealerDeployment'),
                externalErpVendor: profile.getString('externalErpVendor'),
                statusId: profile.getString('statusId') ?: 'ACTIVE',
                createdByUserLogin: profile.getString('createdByUserLogin'),
                createdDate: profile.getTimestamp('createdDate')?.toString(),
                updatedByUserLogin: profile.getString('updatedByUserLogin'),
                updatedDate: profile.getTimestamp('updatedDate')?.toString()
        ]
    }

    /**
     * 模式解析结果的对外视图（GET /tenant/mode 与守卫检查共用）。
     * source: PLATFORM_ADMIN / SYSTEM / PROFILE / ENV / DEFAULT_FACTORY
     */
    static Map modeView(String tenantMode, String source, String partyId, GenericValue profile) {
        boolean dealer = MODE_DEALER == tenantMode
        return [
                tenantMode: tenantMode,
                source: source,
                partyId: partyId,
                dealerDeployment: profile?.getString('dealerDeployment'),
                externalErpVendor: profile?.getString('externalErpVendor'),
                enforcedClosedDomains: ENFORCED_CLOSED_DOMAINS,
                knownDomains: KNOWN_DOMAINS,
                closed: dealer,
                profile: profile == null ? null : profileView(profile)
        ]
    }

    static String denialMessage(String domain, String targetService) {
        String suffix = targetService ? "（目标服务 ${targetService}）" : ''
        return "经销商模式（DEALER）已关闭 ${domain} 功能域的写操作${suffix}；" +
                '请使用进销存/成本/结算域接口，或联系平台管理员调整租户模式'
    }

}
