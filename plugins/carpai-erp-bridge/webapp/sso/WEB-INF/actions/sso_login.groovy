import java.net.URLEncoder
import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.webapp.control.LoginWorker

/**
 * SOFBiz 统一登录换票事件：/sso/control/login?ticket=...&next=/webtools/control/main
 *
 * 只消费一次性换票（60s、单次），不接触浏览器口令；换票成功后交给 OFBiz
 * LoginWorker.loginUserWithUserLoginId 建立标准 Web 会话（JSESSIONID/externalLoginKey/visit），
 * 失败则回跳统一登录页并带 error 参数，便于前端提示与审计排查。
 */
String login() {
    String ticket = request.getParameter('ticket')?.trim()
    String loginBase = System.getenv('SOFBIZ_UNIFIED_LOGIN_URL')?.trim()
    if (!loginBase) {
        loginBase = '/login'
    }
    if (!ticket) {
        redirectWithError(loginBase, 'missing_ticket')
        return 'success'
    }

    Map result
    try {
        result = dispatcher.runSync('carpaiSsoExchange', [ticket: ticket])
    } catch (Exception e) {
        Debug.logError(e, 'SOFBizSsoLogin')
        redirectWithError(loginBase, 'exchange_exception')
        return 'success'
    }

    int code = result.code instanceof Number ? ((Number) result.code).intValue() : 0
    String userLoginId = result.data?.userLoginId?.toString()?.trim()
    if (code != 0 || !userLoginId) {
        Debug.logWarning("SSO 换票失败 code=${code}: ${result.message}", 'SOFBizSsoLogin')
        redirectWithError(loginBase, 'exchange_failed')
        return 'success'
    }

    String outcome
    try {
        outcome = LoginWorker.loginUserWithUserLoginId(request, response, userLoginId)
    } catch (Exception e) {
        Debug.logError(e, 'SOFBizSsoLogin')
        redirectWithError(loginBase, 'session_login_exception')
        return 'success'
    }
    if (outcome != 'success') {
        redirectWithError(loginBase, 'session_login_failed')
        return 'success'
    }

    String next = request.getParameter('next')?.trim()
    // 只允许站内相对路径，避免开放重定向。
    if (!next || !next.startsWith('/') || next.startsWith('//')) {
        next = '/webtools/control/main'
    }
    response.sendRedirect(next)
    return 'success'
}

private void redirectWithError(String base, String reason) {
    String separator = base.contains('?') ? '&' : '?'
    response.sendRedirect(base + separator + 'error=' + URLEncoder.encode(reason, 'UTF-8'))
}
