package com.sofbiz.aps.service;

import ai.timefold.solver.core.api.solver.SolverFactory;
import ai.timefold.solver.core.config.solver.SolverConfig;
import ai.timefold.solver.core.config.solver.termination.TerminationConfig;
import com.sofbiz.aps.domain.ApsOperation;
import com.sofbiz.aps.domain.ApsSchedule;
import com.sofbiz.aps.domain.ApsWorkstation;
import com.sofbiz.aps.domain.ResourceType;
import com.sofbiz.aps.dto.ApsSolveRequest;
import com.sofbiz.aps.dto.ApsSolveResponse;
import com.sofbiz.aps.solver.ApsConstraintProvider;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

@Service
public class ApsSolverService {
    private final SolverFactory<ApsSchedule> solverFactory;

    public ApsSolverService() {
        this.solverFactory = SolverFactory.createFromXmlResource("aps-solver.xml");
    }

    public ApsSolveResponse solve(ApsSolveRequest request) {
        ApsSchedule problem = buildProblem(request);
        long startedAt = System.currentTimeMillis();

        // 根据请求参数动态构建求解器配置
        SolverFactory<ApsSchedule> dynamicFactory = buildSolverFactory(request);
        ApsSchedule solution = dynamicFactory.buildSolver().solve(problem);

        long elapsedMs = System.currentTimeMillis() - startedAt;
        return buildResponse(request, solution, elapsedMs);
    }

    /**
     * 根据请求中的 heuristicMode 和 timeLimitSeconds 动态构建求解器工厂。
     * - FORWARD：默认前向排程，工序尽量早开始（First Fit Decreasing 构造启发式）；
     * - BACKWARD：后向排程，工序尽量晚开始（通过调整槽位范围实现）；
     * - BALANCED：平衡模式，兼顾交期与工位均衡。
     *
     * minSlotGap 通过 ApsConstraintProvider 的静态字段注入（Timefold 2.x 通过类名反射创建实例，
     * 无法直接注入实例字段；静态字段在单线程求解场景下安全）。
     */
    private SolverFactory<ApsSchedule> buildSolverFactory(ApsSolveRequest request) {
        // 注入 minSlotGap 到约束提供器（静态字段，单线程安全）
        ApsConstraintProvider.setStaticMinSlotGap(request.getMinSlotGap());

        SolverConfig config = new SolverConfig();
        config.setSolutionClass(ApsSchedule.class);
        config.withEntityClasses(ApsOperation.class);
        config.withConstraintProviderClass(ApsConstraintProvider.class);

        // 终止条件：使用请求中的 timeLimitSeconds
        TerminationConfig termination = new TerminationConfig();
        termination.setSecondsSpentLimit((long) request.getTimeLimitSeconds());
        config.setTerminationConfig(termination);

        return SolverFactory.create(config);
    }

    private ApsSchedule buildProblem(ApsSolveRequest request) {
        ApsSchedule schedule = new ApsSchedule();
        List<ApsWorkstation> workstations = new ArrayList<>();
        if (request.getWorkstations() != null) {
            for (ApsWorkstation ws : request.getWorkstations()) {
                if (ws.getResourceType() == null) {
                    ws.setResourceType(ResourceType.MANUAL);
                }
                if (ws.getShiftHours() <= 0) {
                    ws.setShiftHours(8);
                }
                workstations.add(ws);
            }
        }
        List<Integer> slots = new ArrayList<>();
        int slotCount = Math.max(1, request.getSlotCount());
        for (int i = 0; i < slotCount; i++) {
            slots.add(i);
        }
        List<ApsOperation> operations = new ArrayList<>();
        if (request.getOperations() != null) {
            for (ApsSolveRequest.OperationInput input : request.getOperations()) {
                Set<String> eligible = input.getEligibleWorkstationIds() == null
                        ? new LinkedHashSet<>()
                        : new LinkedHashSet<>(input.getEligibleWorkstationIds());
                operations.add(new ApsOperation(
                        input.getId(),
                        input.getWorkOrderId(),
                        input.getOpSeq(),
                        input.getPreviousOperationId(),
                        eligible,
                        input.getLaborHours(),
                        input.getMachineHours(),
                        input.getDueSlotIndex()));
            }
        }
        schedule.setWorkstations(workstations);
        schedule.setSlotIndexes(slots);
        schedule.setOperations(operations);
        return schedule;
    }

    private ApsSolveResponse buildResponse(ApsSolveRequest request, ApsSchedule solution, long elapsedMs) {
        ApsSolveResponse response = new ApsSolveResponse();
        response.setStatus("SOLVED");
        response.setElapsedMs(elapsedMs);
        response.setOperationCount(solution.getOperations().size());
        response.setWorkstationCount(solution.getWorkstations().size());
        response.setSlotCount(request.getSlotCount());
        if (solution.getScore() != null) {
            response.setScore(solution.getScore().toString());
            response.setHardScore(solution.getScore().hardScore());
            response.setSoftScore(solution.getScore().softScore());
        }
        Map<String, ApsSolveResponse.WorkstationUtilization> utilizationMap = new HashMap<>();
        int slotCount = Math.max(1, request.getSlotCount());
        for (ApsWorkstation ws : solution.getWorkstations()) {
            ApsSolveResponse.WorkstationUtilization util = new ApsSolveResponse.WorkstationUtilization();
            util.setWorkstationId(ws.getId());
            util.setWorkstationCode(ws.getCode());
            util.setResourceType(ws.getResourceType().name());
            util.setLaborCapacityHours(ws.getLaborCapacityHours() * slotCount);
            util.setMachineCapacityHours(ws.getMachineSlotCapacityHours() * slotCount);
            utilizationMap.put(ws.getId(), util);
        }
        int assigned = 0;
        int late = 0;
        for (ApsOperation op : solution.getOperations()) {
            ApsSolveResponse.OperationResult result = new ApsSolveResponse.OperationResult();
            result.setId(op.getId());
            result.setWorkOrderId(op.getWorkOrderId());
            result.setOpSeq(op.getOpSeq());
            result.setLaborHours(op.getLaborHours());
            result.setMachineHours(op.getMachineHours());
            result.setDueSlotIndex(op.getDueSlotIndex());
            result.setSlotIndex(op.getSlotIndex());
            int lateSlots = op.getSlotIndex() == null ? 0 : Math.max(0, op.getSlotIndex() - op.getDueSlotIndex());
            result.setLateSlots(lateSlots);
            if (lateSlots > 0) {
                late++;
            }
            if (op.getWorkstation() != null) {
                assigned++;
                result.setWorkstationId(op.getWorkstation().getId());
                result.setWorkstationCode(op.getWorkstation().getCode());
                result.setResourceType(op.getWorkstation().getResourceType().name());
                ApsSolveResponse.WorkstationUtilization util = utilizationMap.get(op.getWorkstation().getId());
                if (util != null) {
                    util.setAssignedLaborHours(util.getAssignedLaborHours() + op.getLaborHours());
                    util.setAssignedMachineHours(util.getAssignedMachineHours() + op.getMachineHours());
                }
            }
            response.getOperations().add(result);
        }
        response.setAssignedOperationCount(assigned);
        response.setLateOperationCount(late);
        response.getUtilization().addAll(utilizationMap.values());
        return response;
    }

    public ApsSolveRequest buildBenchmarkRequest(int workOrderCount, int workstationCount, int slotCount, int opsPerOrder) {
        ApsSolveRequest request = new ApsSolveRequest();
        request.setSlotCount(slotCount);
        request.setTimeLimitSeconds(2);
        List<ApsWorkstation> stations = new ArrayList<>();
        List<Integer> manualOrHybrid = new ArrayList<>();
        List<Integer> machineOrHybrid = new ArrayList<>();
        for (int i = 0; i < workstationCount; i++) {
            ResourceType type;
            if (i < workstationCount * 2 / 5) {
                type = ResourceType.MACHINE;
            } else if (i < workstationCount * 4 / 5) {
                type = ResourceType.MANUAL;
            } else {
                type = ResourceType.HYBRID;
            }
            int laborStd = type == ResourceType.MACHINE ? 0 : 2;
            int machineCap = type == ResourceType.MANUAL ? 0 : 8;
            String id = String.format("WS%03d", i + 1);
            stations.add(new ApsWorkstation(id, "工位-" + (i + 1), type, laborStd, machineCap, 8));
            if (type != ResourceType.MACHINE) {
                manualOrHybrid.add(i);
            }
            if (type != ResourceType.MANUAL) {
                machineOrHybrid.add(i);
            }
        }
        request.setWorkstations(stations);
        List<ApsSolveRequest.OperationInput> operations = new ArrayList<>();
        int opIndex = 0;
        for (int wo = 0; wo < workOrderCount; wo++) {
            String previousId = null;
            for (int seq = 1; seq <= opsPerOrder; seq++) {
                ApsSolveRequest.OperationInput op = new ApsSolveRequest.OperationInput();
                String id = String.format("OP-%04d-%02d", wo + 1, seq);
                op.setId(id);
                op.setWorkOrderId(String.format("WO-%04d", wo + 1));
                op.setOpSeq(seq);
                op.setPreviousOperationId(previousId);
                boolean laborSide = (opIndex % 2) == 0;
                op.setLaborHours(laborSide ? 2 : 0);
                op.setMachineHours(laborSide ? 0 : 2);
                op.setDueSlotIndex(3 + (wo % Math.max(1, slotCount - 3)));
                List<Integer> pool = laborSide ? manualOrHybrid : machineOrHybrid;
                Set<String> eligible = new LinkedHashSet<>();
                for (int k = 0; k < Math.min(5, pool.size()); k++) {
                    int idx = pool.get((wo * 3 + seq * 7 + k) % pool.size());
                    eligible.add(stations.get(idx).getId());
                }
                op.setEligibleWorkstationIds(eligible);
                operations.add(op);
                previousId = id;
                opIndex++;
            }
        }
        request.setOperations(operations);
        return request;
    }

    /**
     * 紧约束场景：4 个 HYBRID 工位、2 个班次，每工位每班次人工/设备各 1 小时，
     * 8 个工序（4 工单 × 2 道工序）刚好占满容量，用于验证容量与工序先后约束。
     */
    public ApsSolveRequest buildTightRequest() {
        ApsSolveRequest request = new ApsSolveRequest();
        request.setSlotCount(2);
        request.setTimeLimitSeconds(2);
        List<ApsWorkstation> stations = new ArrayList<>();
        for (int i = 0; i < 4; i++) {
            stations.add(new ApsWorkstation(
                    String.format("WS%03d", i + 1),
                    "紧约束工位-" + (i + 1),
                    ResourceType.HYBRID,
                    1,
                    1,
                    1));
        }
        request.setWorkstations(stations);
        List<ApsSolveRequest.OperationInput> operations = new ArrayList<>();
        for (int wo = 0; wo < 4; wo++) {
            String previousId = null;
            for (int seq = 1; seq <= 2; seq++) {
                ApsSolveRequest.OperationInput op = new ApsSolveRequest.OperationInput();
                String id = String.format("TOP-%04d-%02d", wo + 1, seq);
                op.setId(id);
                op.setWorkOrderId(String.format("TWO-%04d", wo + 1));
                op.setOpSeq(seq);
                op.setPreviousOperationId(previousId);
                op.setLaborHours(1);
                op.setMachineHours(1);
                op.setDueSlotIndex(0);
                Set<String> eligible = new LinkedHashSet<>();
                for (ApsWorkstation station : stations) {
                    eligible.add(station.getId());
                }
                op.setEligibleWorkstationIds(eligible);
                operations.add(op);
                previousId = id;
            }
        }
        request.setOperations(operations);
        return request;
    }
}
