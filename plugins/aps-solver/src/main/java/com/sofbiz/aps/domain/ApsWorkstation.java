package com.sofbiz.aps.domain;

/**
 * 工位/工作中心，直接对齐 PS 基础排班的 CarpaiWorkstation 三态：
 * MACHINE / MANUAL / HYBRID。
 */
public class ApsWorkstation {
    private String id;
    private String code;
    private ResourceType resourceType = ResourceType.MANUAL;
    private int laborCountStd = 1;
    private int machineCapacityHours = 8;
    private int shiftHours = 8;

    public ApsWorkstation() {
    }

    public ApsWorkstation(String id, String code, ResourceType resourceType,
                          int laborCountStd, int machineCapacityHours, int shiftHours) {
        this.id = id;
        this.code = code;
        this.resourceType = resourceType;
        this.laborCountStd = laborCountStd;
        this.machineCapacityHours = machineCapacityHours;
        this.shiftHours = shiftHours;
    }

    public String getId() {
        return id;
    }

    public void setId(String id) {
        this.id = id;
    }

    public String getCode() {
        return code;
    }

    public void setCode(String code) {
        this.code = code;
    }

    public ResourceType getResourceType() {
        return resourceType;
    }

    public void setResourceType(ResourceType resourceType) {
        this.resourceType = resourceType;
    }

    public int getLaborCountStd() {
        return laborCountStd;
    }

    public void setLaborCountStd(int laborCountStd) {
        this.laborCountStd = laborCountStd;
    }

    public int getMachineCapacityHours() {
        return machineCapacityHours;
    }

    public void setMachineCapacityHours(int machineCapacityHours) {
        this.machineCapacityHours = machineCapacityHours;
    }

    public int getShiftHours() {
        return shiftHours;
    }

    public void setShiftHours(int shiftHours) {
        this.shiftHours = shiftHours;
    }

    public int getLaborCapacityHours() {
        if (resourceType == ResourceType.MACHINE) {
            return 0;
        }
        return laborCountStd * shiftHours;
    }

    public int getMachineSlotCapacityHours() {
        if (resourceType == ResourceType.MANUAL) {
            return 0;
        }
        return machineCapacityHours;
    }
}
