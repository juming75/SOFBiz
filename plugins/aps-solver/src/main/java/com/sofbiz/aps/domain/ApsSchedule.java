package com.sofbiz.aps.domain;

import ai.timefold.solver.core.api.domain.solution.PlanningEntityCollectionProperty;
import ai.timefold.solver.core.api.domain.solution.PlanningScore;
import ai.timefold.solver.core.api.domain.solution.PlanningSolution;
import ai.timefold.solver.core.api.domain.solution.ProblemFactCollectionProperty;
import ai.timefold.solver.core.api.domain.valuerange.ValueRangeProvider;
import ai.timefold.solver.core.api.score.HardSoftScore;

import java.util.ArrayList;
import java.util.List;

@PlanningSolution
public class ApsSchedule {
    @PlanningEntityCollectionProperty
    private List<ApsOperation> operations = new ArrayList<>();

    @ProblemFactCollectionProperty
    @ValueRangeProvider(id = "workstationRange")
    private List<ApsWorkstation> workstations = new ArrayList<>();

    @ValueRangeProvider(id = "slotRange")
    private List<Integer> slotIndexes = new ArrayList<>();

    @PlanningScore
    private HardSoftScore score;

    public List<ApsOperation> getOperations() {
        return operations;
    }

    public void setOperations(List<ApsOperation> operations) {
        this.operations = operations;
    }

    public List<ApsWorkstation> getWorkstations() {
        return workstations;
    }

    public void setWorkstations(List<ApsWorkstation> workstations) {
        this.workstations = workstations;
    }

    public List<Integer> getSlotIndexes() {
        return slotIndexes;
    }

    public void setSlotIndexes(List<Integer> slotIndexes) {
        this.slotIndexes = slotIndexes;
    }

    public HardSoftScore getScore() {
        return score;
    }

    public void setScore(HardSoftScore score) {
        this.score = score;
    }
}
