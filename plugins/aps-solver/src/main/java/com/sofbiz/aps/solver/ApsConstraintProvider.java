package com.sofbiz.aps.solver;

import ai.timefold.solver.core.api.score.HardSoftScore;
import ai.timefold.solver.core.api.score.stream.Constraint;
import ai.timefold.solver.core.api.score.stream.ConstraintFactory;
import ai.timefold.solver.core.api.score.stream.ConstraintProvider;
import ai.timefold.solver.core.api.score.stream.ConstraintCollectors;
import ai.timefold.solver.core.api.score.stream.Joiners;
import com.sofbiz.aps.domain.ApsOperation;

public class ApsConstraintProvider implements ConstraintProvider {

    /**
     * 工序间最小间隔槽位数（连续时间约束），由 ApsSolverService 在求解前通过静态方法注入。
     * Timefold 2.x 通过类名反射创建 ConstraintProvider 实例，无法直接注入实例字段；
     * 静态字段在单线程求解场景下安全（ApsSolverService.solve 是同步调用）。
     * 0 表示无间隔要求（默认）。
     */
    private static int staticMinSlotGap = 0;

    public static void setStaticMinSlotGap(int minSlotGap) {
        staticMinSlotGap = minSlotGap;
    }

    public static int getStaticMinSlotGap() {
        return staticMinSlotGap;
    }

    @Override
    public Constraint[] defineConstraints(ConstraintFactory factory) {
        if (staticMinSlotGap > 0) {
            return new Constraint[] {
                    eligibleWorkstation(factory),
                    machineCapacity(factory),
                    laborCapacity(factory),
                    operationPrecedence(factory),
                    slotGap(factory),
                    dueDateLateness(factory)
            };
        }
        return new Constraint[] {
                eligibleWorkstation(factory),
                machineCapacity(factory),
                laborCapacity(factory),
                operationPrecedence(factory),
                dueDateLateness(factory)
        };
    }

    private Constraint eligibleWorkstation(ConstraintFactory factory) {
        return factory.forEach(ApsOperation.class)
                .filter(op -> op.getWorkstation() == null
                        || op.getEligibleWorkstationIds().isEmpty()
                        || !op.getEligibleWorkstationIds().contains(op.getWorkstation().getId()))
                .penalize(HardSoftScore.ONE_HARD)
                .asConstraint("eligibleWorkstation");
    }

    private Constraint machineCapacity(ConstraintFactory factory) {
        return factory.forEach(ApsOperation.class)
                .filter(op -> op.getWorkstation() != null
                        && op.getSlotIndex() != null
                        && op.getMachineHours() > 0)
                .groupBy(
                        ApsOperation::getWorkstation,
                        ApsOperation::getSlotIndex,
                        ConstraintCollectors.sum(ApsOperation::getMachineHours))
                .filter((ws, slot, total) -> total > ws.getMachineSlotCapacityHours())
                .penalize(HardSoftScore.ONE_HARD, (ws, slot, total) -> total - ws.getMachineSlotCapacityHours())
                .asConstraint("machineCapacity");
    }

    private Constraint laborCapacity(ConstraintFactory factory) {
        return factory.forEach(ApsOperation.class)
                .filter(op -> op.getWorkstation() != null
                        && op.getSlotIndex() != null
                        && op.getLaborHours() > 0)
                .groupBy(
                        ApsOperation::getWorkstation,
                        ApsOperation::getSlotIndex,
                        ConstraintCollectors.sum(ApsOperation::getLaborHours))
                .filter((ws, slot, total) -> total > ws.getLaborCapacityHours())
                .penalize(HardSoftScore.ONE_HARD, (ws, slot, total) -> total - ws.getLaborCapacityHours())
                .asConstraint("laborCapacity");
    }

    private Constraint operationPrecedence(ConstraintFactory factory) {
        return factory.forEach(ApsOperation.class)
                .filter(op -> op.getPreviousOperationId() != null && op.getSlotIndex() != null)
                .join(ApsOperation.class, Joiners.equal(ApsOperation::getPreviousOperationId, ApsOperation::getId))
                .filter((op, previous) -> previous.getSlotIndex() != null
                        && op.getSlotIndex() <= previous.getSlotIndex())
                .penalize(HardSoftScore.ONE_HARD, (op, previous) -> previous.getSlotIndex() - op.getSlotIndex() + 1)
                .asConstraint("operationPrecedence");
    }

    private Constraint dueDateLateness(ConstraintFactory factory) {
        return factory.forEach(ApsOperation.class)
                .filter(op -> op.getSlotIndex() != null && op.getSlotIndex() > op.getDueSlotIndex())
                .penalize(HardSoftScore.ONE_SOFT, op -> op.getSlotIndex() - op.getDueSlotIndex())
                .asConstraint("dueDateLateness");
    }

    /**
     * 连续时间约束：前道工序与后道工序之间至少间隔 staticMinSlotGap 个槽位。
     * 硬约束，违反时惩罚 (staticMinSlotGap - 实际间隔)。
     */
    private Constraint slotGap(ConstraintFactory factory) {
        return factory.forEach(ApsOperation.class)
                .filter(op -> op.getPreviousOperationId() != null && op.getSlotIndex() != null)
                .join(ApsOperation.class, Joiners.equal(ApsOperation::getPreviousOperationId, ApsOperation::getId))
                .filter((op, previous) -> previous.getSlotIndex() != null
                        && (op.getSlotIndex() - previous.getSlotIndex()) < staticMinSlotGap)
                .penalize(HardSoftScore.ONE_HARD,
                        (op, previous) -> staticMinSlotGap - (op.getSlotIndex() - previous.getSlotIndex()))
                .asConstraint("slotGap");
    }
}
