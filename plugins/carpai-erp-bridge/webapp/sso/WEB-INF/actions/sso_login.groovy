import java.net.URLEncoder
import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.webapp.control.ExternalLoginKeysManager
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
    // /sso 与 /webtools 等是独立 Tomcat context，JSESSIONID 不跨 context 共享（原生跨 webapp 跳转靠
    // RequestHandler 附加 externalLoginKey 实现跨 context 建会话）。这里按同一机制给目标 context
    // 授权并附加 externalLoginKey，目标 webapp 兑换后建立自己的已登录会话。
    // 注意 getExternalLoginKey 读 request 属性的 userLogin，而 LoginWorker 登录只写 session 属性，
    // 需先把 session 里的 userLogin 补到 request 上才能铸造 key。
    try {
        if (session.getAttribute('userLogin') != null && request.getAttribute('userLogin') == null) {
            request.setAttribute('userLogin', session.getAttribute('userLogin'))
        }
        String externalKey = ExternalLoginKeysManager.getExternalLoginKey(request)
        if (externalKey) {
            ExternalLoginKeysManager.registerInterAppDestination(externalKey, next)
            next = next + (next.contains('?') ? '&' : '?') + 'externalLoginKey=' + URLEncoder.encode(externalKey, 'UTF-8')
        } else {
            Debug.logWarning('externalLoginKey 铸造为空（userLogin 缺失？），跳转将按游客处理', 'SOFBizSsoLogin')
        }
    } catch (Exception e) {
        Debug.logError(e, 'SOFBizSsoLogin')
    }
    response.sendRedirect(next)
    return 'success'
}

private void redirectWithError(String base, String reason) {
    String separator = base.contains('?') ? '&' : '?'
    response.sendRedirect(base + separator + 'error=' + URLEncoder.encode(reason, 'UTF-8'))
}
