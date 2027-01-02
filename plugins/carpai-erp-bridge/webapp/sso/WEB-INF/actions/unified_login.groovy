import java.net.URLEncoder
import java.sql.Timestamp
import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.util.EntityQuery
import org.apache.ofbiz.webapp.control.LoginWorker

/**
 * 统一登录收敛入口（替换 common-controller 中 login 请求映射的事件）。
 *
 * Phase 4 彻底版：按 Host 分流 ERP 员工直达入口。
 *
 * - Host ∈ {erp.local, erp.sofbiz.com}（ERP 独立入口域名）：
 *     GET  无凭据 → 渲染 ERP 风格登录页（/sso/erp-login view），员工书签直达无需被弹到商城页；
 *     POST 带凭据 → 原生 LoginWorker.login 建会话，成功后查 UserLoginSecurityGroup
 *                   按岗位组算 next（仓库/生产/财务/人力），302 到对应 ERP 模块工作台；
 * - 其他 Host（localhost / 127.0.0.1 / 商城域名）：维持现状
 *     GET  无凭据 → 302 到 SOFBiz 商城统一登录页（带 redirect 回跳）；
 *     POST 带凭据 → 原生 LoginWorker.login（break-glass 运维排障）；
 * - 未配置 SOFBIZ_UNIFIED_LOGIN_URL 时行为与原生 LoginWorker.login 完全一致。
 *
 * ERP 员工按岗位组选落点优先级（多组并存取最高）：
 *   FACILITY / CARPAI_FAC_ADMIN → /facility/control/main
 *   MANUFACTURING               → /manufacturing/control/main
 *   ACCOUNTING                  → /accounting/control/main
 *   HUMANRES                    → /humanres/control/main
 *   其他（仅 FULLADMIN / CARPAI_FACTORY 无岗位组）→ /webtools/control/main
 */

String login() {
    String serverName = request.getServerName()?.toLowerCase()?.trim() ?: ''
    // ERP 独立入口域名白名单；必须在方法内声明（控制器脚本顶层声明不在方法作用域内）
    String erpHostsCsv = 'erp.local,erp.sofbiz.com'
    List<String> erpHosts = (erpHostsCsv.split(',') as List).collect { it.trim().toLowerCase() }
    boolean isErpHost = erpHosts.contains(serverName)

    String username = request.getParameter('USERNAME')
    String password = request.getParameter('PASSWORD')
    boolean hasCredentials = (username != null && !username.trim().isEmpty()) || (password != null && !password.isEmpty())

    // ERP 独立入口：GET 无凭据 → 渲染 ERP 风格登录页（不再弹到商城）
    if (isErpHost && !hasCredentials) {
        return 'erp-login'
    }

    // POST 带凭据（含 ERP 入口与默认入口两种）：原生登录，ERP 入口成功后按岗位组选落点
    if (hasCredentials) {
        String loginResult = LoginWorker.login(request, response)
        // LoginWorker.login 返回 null/success 表示登录成功；失败时它自己写错误响应并返回 'error'
        if ('success'.equals(loginResult) || loginResult == null) {
            // 仅 ERP 入口需要按岗位组算 next；其他 Host 维持原生 success view=main 行为
            if (isErpHost) {
                String next = resolveErpNextFromSession()
                // 显式 next 参数优先（员工书签直达某模块）
                String explicitNext = request.getParameter('next')?.trim()
                if (explicitNext && explicitNext.startsWith('/') && !explicitNext.startsWith('//')) {
                    next = explicitNext
                }
                try {
                    response.sendRedirect(next)
                    return 'unified'
                } catch (Exception e) {
                    Debug.logError(e, 'SOFBizUnifiedLogin')
                }
            }
        }
        return loginResult
    }

    // 其他 Host GET 无凭据 → 302 到商城统一登录页（原有逻辑）
    String unifiedUrl = System.getenv('SOFBIZ_UNIFIED_LOGIN_URL')?.trim()
    if (unifiedUrl) {
        String next = request.getParameter('next')?.trim()
        if (!next || !next.startsWith('/') || next.startsWith('//')) {
            Object previous = session.getAttribute('_PREVIOUS_REQUEST_')
            next = (previous instanceof String && previous.startsWith('/') && !previous.startsWith('//'))
                    ? previous : '/webtools/control/main'
        }
        String separator = unifiedUrl.contains('?') ? '&' : '?'
        try {
            response.sendRedirect(unifiedUrl + separator + 'redirect=' + URLEncoder.encode(next, 'UTF-8'))
        } catch (Exception e) {
            Debug.logError(e, 'SOFBizUnifiedLogin')
            return LoginWorker.login(request, response)
        }
        return 'unified'
    }
    return LoginWorker.login(request, response)
}

/**
 * 从 OFBiz 会话中的 userLogin 解析 SecurityGroup，按优先级选 ERP 模块工作台路径。
 * 查不到组时回退 /webtools/control/main（系统管理）。
 */
String resolveErpNextFromSession() {
    try {
        Object userLogin = session.getAttribute('userLogin')
        if (userLogin instanceof org.apache.ofbiz.entity.GenericValue) {
            String userLoginId = ((org.apache.ofbiz.entity.GenericValue) userLogin).getString('userLoginId')
            if (userLoginId) {
                Timestamp now = UtilDateTime.nowTimestamp()
                List groups = EntityQuery.use(delegator).from('UserLoginSecurityGroup')
                        .where('userLoginId', userLoginId)
                        .filterByDate(now, 'fromDate', 'thruDate')
                        .queryList()
                Set groupIds = groups*.getString('groupId').toSet()
                if (groupIds.any { it in ['FACILITY', 'CARPAI_FAC_ADMIN'] }) {
                    return '/facility/control/main'
                }
                if (groupIds.contains('MANUFACTURING')) {
                    return '/manufacturing/control/main'
                }
                if (groupIds.contains('ACCOUNTING')) {
                    return '/accounting/control/main'
                }
                if (groupIds.contains('HUMANRES')) {
                    return '/humanres/control/main'
                }
            }
        }
    } catch (Exception e) {
        Debug.logError(e, 'SOFBizUnifiedLogin')
    }
    return '/webtools/control/main'
}
