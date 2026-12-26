import java.net.URLEncoder
import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.webapp.control.LoginWorker

/**
 * 统一登录收敛入口（替换 common-controller 中 login 请求映射的事件）。
 *
 * - 配置 `SOFBIZ_UNIFIED_LOGIN_URL` 后，未登录 GET 直接 302 到 SOFBiz 统一登录页，
 *   并通过 `redirect` 参数带上原目标路径；
 * - 仍保留 POST 账号口令的兼容分支（break-glass/运维排障），避免统一登录不可用时锁死后台；
 * - 未配置环境变量时行为与原生 LoginWorker.login 完全一致。
 */
String login() {
    String unifiedUrl = System.getenv('SOFBIZ_UNIFIED_LOGIN_URL')?.trim()
    String username = request.getParameter('USERNAME')
    String password = request.getParameter('PASSWORD')
    boolean hasCredentials = (username != null && !username.trim().isEmpty()) || (password != null && !password.isEmpty())

    if (unifiedUrl && !hasCredentials) {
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
