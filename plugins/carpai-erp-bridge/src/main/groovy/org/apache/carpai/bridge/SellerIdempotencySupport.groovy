package org.apache.carpai.bridge

import java.sql.SQLException
import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.entity.Delegator
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.transaction.TransactionUtil
import org.apache.ofbiz.entity.util.EntityQuery

/**
 * R2 并发创建的确定性幂等回读支持（seller-data Task 10 评审 F3）。
 *
 * 背景：成本费率/合规规则/备货参数与确认等「先按自然键查询 → 不存在则插入」的创建接口，
 * 在真实并发（或客户端重试与首次请求重叠）下两个事务可能同时通过预检查，唯一索引只拒绝其中一个；
 * 若直接把唯一冲突抛到外层 catch，失败方会收到 500，调用方无法安全重试。
 *
 * 正确分支（与 get-or-create 幂等写入经验一致）：
 * 1. INSERT 捕获异常；
 * 2. 用 {@link #isUniqueViolation} 沿因果链识别 23505/1062 等唯一约束冲突（排除 NOT NULL/FK/CHECK）；
 * 3. PostgreSQL 下语句报错会中止当前事务（"current transaction is aborted"），必须先
 *    {@link TransactionUtil#rollback()} 结束中止事务，才能在自动提交连接中回读已提交的获胜行；
 * 4. 回读到获胜行后由调用方做同体比较：同体返回 replayed=true（HTTP 200），异体返回 409。
 *
 * 本类只提供无状态判定与「回滚 + 回读」原语，不绑定具体实体的比较/文档逻辑。
 */
final class SellerIdempotencySupport {

    private static final String MODULE = 'SellerIdempotencySupport'

    private SellerIdempotencySupport() {
    }

    /**
     * 判断异常因果链中是否包含唯一约束/主键冲突。
     * 仅唯一类 SQLSTATE（PostgreSQL 23505、MySQL 1062、H2 23505/30000）或明确的冲突文案才命中，
     * 避免把 NOT NULL(23502)、外键(23503)、CHECK(23514) 误判为可回读的重复。
     *
     * @param throwable 捕获到的异常（OFBiz 可能包成 GenericEntityException/GenericDataSourceException）
     * @param constraintName 可选的具体索引/约束名（如 CARPAI_CR_KEY_UQ），文案命中可加强判定
     */
    static boolean isUniqueViolation(Throwable throwable, String constraintName = null) {
        Throwable cursor = throwable
        while (cursor != null) {
            if (cursor instanceof SQLException) {
                SQLException sqlEx = (SQLException) cursor
                String state = sqlEx.getSQLState()
                // 仅唯一约束冲突（PostgreSQL 23505）视为重复，避免误纳 NOT NULL/FK/CHECK 等 23xxx
                if (state != null && state == '23505') {
                    return true
                }
                int code = sqlEx.getErrorCode()
                if (code == 1062 || code == 23505 || code == 30000) {
                    return true
                }
            }
            String message = cursor.getMessage() ?: ''
            if (message.contains('duplicate key') || message.contains('Duplicate entry')
                    || message.contains('unique constraint')
                    || message.contains('Unique index or primary key violation')) {
                return true
            }
            if (constraintName != null && !constraintName.trim().isEmpty()
                    && message.contains(constraintName)) {
                return true
            }
            cursor = cursor.getCause()
        }
        return false
    }

    /**
     * 唯一冲突后的恢复原语：回滚已被数据库中止的事务，再按自然键回读并发获胜行。
     *
     * 调用方使用方式：
     * <pre>
     * try {
     *     row.create()
     * } catch (Exception createEx) {
     *     GenericValue raced = SellerIdempotencySupport.rollbackAndFind(
     *             delegator, 'CarpaiCostRate', [rateKey: rateKey], createEx)
     *     if (raced == null) throw createEx          // 非唯一冲突或回读为空：保留原 500 语义
     *     if (samePayload(raced, normalized)) return ok([...replayed: true], 200)
     *     return fail(409, 40910, '...')
     * }
     * </pre>
     *
     * @return 回读到的已提交获胜行；异常不是唯一冲突、回滚失败或回读为空时返回 null
     */
    static GenericValue rollbackAndFind(Delegator delegator, String entityName,
                                        Map<String, Object> keyFields, Throwable cause) {
        if (delegator == null || entityName == null || keyFields == null || keyFields.isEmpty()) {
            return null
        }
        if (!isUniqueViolation(cause, null)) {
            return null
        }
        Debug.logInfo("R2 捕获唯一约束冲突，回滚中止事务后回读 entity=${entityName} keys=${keyFields}", MODULE)
        try {
            TransactionUtil.rollback()
        } catch (Exception rollbackEx) {
            Debug.logWarning(rollbackEx, MODULE)
        }
        GenericValue raced = null
        try {
            raced = EntityQuery.use(delegator).from(entityName).where(keyFields).queryOne()
            if (raced != null) {
                Debug.logInfo("R2 冲突回读命中获胜行 entity=${entityName} keys=${keyFields}", MODULE)
            }
        } catch (Exception queryEx) {
            Debug.logError(queryEx, "R2 唯一冲突后回读失败 entity=${entityName} keys=${keyFields}", MODULE)
        }
        return raced
    }

}
