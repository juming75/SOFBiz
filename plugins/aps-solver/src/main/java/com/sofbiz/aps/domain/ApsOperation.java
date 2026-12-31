package com.sofbiz.aps.domain;

import ai.timefold.solver.core.api.domain.entity.PlanningEntity;
import ai.timefold.solver.core.api.domain.common.PlanningId;
import ai.timefold.solver.core.api.domain.variable.PlanningVariable;

import java.util.LinkedHashSet;
import java.util.Set;

@PlanningEntity
public class ApsOperation {
    @PlanningId
    private String id;
    private String workOrderId;
    private int opSeq;
    private String previousOperationId;
    private Set<String> eligibleWorkstationIds = new LinkedHashSet<>();
    private int laborHours;
    private int machineHours;
    private int dueSlotIndex;

    @PlanningVariable(valueRangeProviderRefs = "workstationRange")
    private ApsWorkstation workstation;

    @PlanningVariable(valueRangeProviderRefs = "slotRange")
    private Integer slotIndex;

    public ApsOperation() {
    }

    public ApsOperation(String id, String workOrderId, int opSeq, String previousOperationId,
                        Set<String> eligibleWorkstationIds, int laborHours, int machineHours,
                        int dueSlotIndex) {
        this.id = id;
        this.workOrderId = workOrderId;
        this.opSeq = opSeq;
        this.previousOperationId = previousOperationId;
        this.eligibleWorkstationIds = new LinkedHashSet<>(eligibleWorkstationIds);
        this.laborHours = laborHours;
        this.machineHours = machineHours;
        this.dueSlotIndex = dueSlotIndex;
    }

    public String getId() {
        return id;
    }

    public void setId(String id) {
        this.id = id;
    }

    public String getWorkOrderId() {
        return workOrderId;
    }

    public void setWorkOrderId(String workOrderId) {
        this.workOrderId = workOrderId;
    }

    public int getOpSeq() {
        return opSeq;
    }

    public void setOpSeq(int opSeq) {
        this.opSeq = opSeq;
    }

    public String getPreviousOperationId() {
        return previousOperationId;
    }

    public void setPreviousOperationId(String previousOperationId) {
        this.previousOperationId = previousOperationId;
    }

    public Set<String> getEligibleWorkstationIds() {
        return eligibleWorkstationIds;
    }

    public void setEligibleWorkstationIds(Set<String> eligibleWorkstationIds) {
        this.eligibleWorkstationIds = eligibleWorkstationIds;
    }

    public int getLaborHours() {
        return laborHours;
    }

    public void setLaborHours(int laborHours) {
        this.laborHours = laborHours;
    }

    public int getMachineHours() {
        return machineHours;
    }

    public void setMachineHours(int machineHours) {
        this.machineHours = machineHours;
    }

    public int getDueSlotIndex() {
        return dueSlotIndex;
    }

    public void setDueSlotIndex(int dueSlotIndex) {
        this.dueSlotIndex = dueSlotIndex;
    }

    public ApsWorkstation getWorkstation() {
        return workstation;
    }

    public void setWorkstation(ApsWorkstation workstation) {
        this.workstation = workstation;
    }

    public Integer getSlotIndex() {
        return slotIndex;
    }

    public void setSlotIndex(Integer slotIndex) {
        this.slotIndex = slotIndex;
    }
}
