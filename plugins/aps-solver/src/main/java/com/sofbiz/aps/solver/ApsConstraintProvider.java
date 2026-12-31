package com.sofbiz.aps.solver;

import ai.timefold.solver.core.api.score.HardSoftScore;
import ai.timefold.solver.core.api.score.stream.Constraint;
import ai.timefold.solver.core.api.score.stream.ConstraintFactory;
import ai.timefold.solver.core.api.score.stream.ConstraintProvider;
import ai.timefold.solver.core.api.score.stream.ConstraintCollectors;
import ai.timefold.solver.core.api.score.stream.Joiners;
import com.sofbiz.aps.domain.ApsOperation;

public class ApsConstraintProvider implements ConstraintProvider {

    @Override
    public Constraint[] defineConstraints(ConstraintFactory factory) {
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
}
