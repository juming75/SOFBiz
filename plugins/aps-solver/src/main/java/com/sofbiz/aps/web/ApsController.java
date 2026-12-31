package com.sofbiz.aps.web;

import com.sofbiz.aps.dto.ApsSolveRequest;
import com.sofbiz.aps.dto.ApsSolveResponse;
import com.sofbiz.aps.service.ApsSolverService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.Map;

@RestController
@RequestMapping("/aps/v1")
public class ApsController {
    private final ApsSolverService solverService;

    public ApsController(ApsSolverService solverService) {
        this.solverService = solverService;
    }

    @GetMapping("/health")
    public Map<String, Object> health() {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("status", "UP");
        out.put("service", "aps-solver");
        out.put("engine", "Timefold 2.9.0");
        out.put("runtime", "Spring Boot 4.2.1 / Java 25");
        return out;
    }

    @PostMapping("/solve")
    public ApsSolveResponse solve(@RequestBody ApsSolveRequest request) {
        return solverService.solve(request);
    }

    @GetMapping("/benchmark")
    public ApsSolveResponse benchmark(
            @RequestParam(defaultValue = "100") int workOrders,
            @RequestParam(defaultValue = "50") int workstations,
            @RequestParam(defaultValue = "12") int slots,
            @RequestParam(defaultValue = "1") int opsPerOrder) {
        ApsSolveRequest request = solverService.buildBenchmarkRequest(workOrders, workstations, slots, opsPerOrder);
        return solverService.solve(request);
    }
}
