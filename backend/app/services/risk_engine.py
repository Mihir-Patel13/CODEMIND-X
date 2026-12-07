"""Explainable heuristic risk scoring engine (explicitly not a trained ML model)."""

from __future__ import annotations

from dataclasses import dataclass

from app.services.quality import FileQualityMetrics


@dataclass
class FactorScore:
    factor: str
    points: float
    max_points: float
    detail: str


@dataclass
class HeuristicRiskResult:
    score: float
    tier: str  # low | medium | high
    breakdown: list[FactorScore]
    reasons: list[str]


def _score_complexity(quality: FileQualityMetrics, reasons: list[str]) -> FactorScore:
    pts = min(35.0, round(quality.max_complexity * 1.6, 1))
    if quality.max_complexity >= 11:
        reasons.append(f"Max cyclomatic complexity is {quality.max_complexity} (+{pts} pts)")
    return FactorScore(
        factor="Cyclomatic Complexity",
        points=pts,
        max_points=35.0,
        detail=f"Max complexity {quality.max_complexity} (avg {quality.avg_complexity})",
    )


def _is_high_non_parse_finding(f) -> bool:
    return f.severity == "high" and f.finding_kind != "parse_error"


def _count_severity_findings(findings: list) -> tuple[int, int]:
    high_cnt = sum(map(_is_high_non_parse_finding, findings))
    warn_cnt = sum(1 for f in findings if f.severity == "warning")
    return high_cnt, warn_cnt


def _score_findings(quality: FileQualityMetrics, reasons: list[str]) -> FactorScore:
    high_cnt, warn_cnt = _count_severity_findings(quality.findings)
    pts = min(30.0, round(high_cnt * 12.0 + warn_cnt * 5.0, 1))
    if high_cnt + warn_cnt > 0:
        reasons.append(f"{high_cnt} high & {warn_cnt} warning heuristic findings (+{pts} pts)")
    return FactorScore(
        factor="Quality & Pattern Findings",
        points=pts,
        max_points=30.0,
        detail=f"{high_cnt} high, {warn_cnt} warning heuristic findings",
    )


def _score_sloc(quality: FileQualityMetrics, reasons: list[str]) -> FactorScore:
    pts = min(15.0, round((quality.sloc / 400.0) * 15.0, 1))
    if quality.sloc >= 200:
        reasons.append(f"Large module size ({quality.sloc} SLOC, +{pts} pts)")
    return FactorScore(
        factor="Module Size (SLOC)",
        points=pts,
        max_points=15.0,
        detail=f"{quality.sloc} source lines of code",
    )


def _score_coupling(in_degree: int, out_degree: int, reasons: list[str]) -> FactorScore:
    total_deg = in_degree + out_degree
    pts = min(15.0, round((total_deg / 12.0) * 15.0, 1))
    if total_deg >= 5:
        reasons.append(f"High dependency coupling (in={in_degree}, out={out_degree}, +{pts} pts)")
    return FactorScore(
        factor="Dependency Coupling",
        points=pts,
        max_points=15.0,
        detail=f"{in_degree} incoming, {out_degree} outgoing internal edges",
    )


def _score_maintainability(
    quality: FileQualityMetrics,
    has_parse_error: bool,
    reasons: list[str],
) -> FactorScore:
    mi_deficit = max(0.0, 65.0 - quality.maintainability_index)
    pts = 5.0 if has_parse_error else min(5.0, round((mi_deficit / 65.0) * 5.0, 1))
    if has_parse_error:
        reasons.append("File failed Python AST parsing (+5.0 pts)")
    elif pts >= 2.0:
        reasons.append(f"Low Maintainability Index ({quality.maintainability_index}, +{pts} pts)")

    suffix = " (parse error)" if has_parse_error else ""
    return FactorScore(
        factor="Maintainability & Parse Health",
        points=pts,
        max_points=5.0,
        detail=f"Radon MI {quality.maintainability_index}{suffix}",
    )


def compute_heuristic_risk(
    *,
    quality: FileQualityMetrics,
    in_degree: int,
    out_degree: int,
    has_parse_error: bool,
) -> HeuristicRiskResult:
    """Compute a transparent 0-100 heuristic risk score with itemized explanations."""
    reasons: list[str] = []
    breakdown = [
        _score_complexity(quality, reasons),
        _score_findings(quality, reasons),
        _score_sloc(quality, reasons),
        _score_coupling(in_degree, out_degree, reasons),
        _score_maintainability(quality, has_parse_error, reasons),
    ]

    total_score = min(100.0, round(sum(b.points for b in breakdown), 1))
    tier = "high" if total_score >= 60.0 else ("medium" if total_score >= 30.0 else "low")
    if not reasons:
        reasons.append("Low complexity, small module size, and minimal coupling.")

    return HeuristicRiskResult(score=total_score, tier=tier, breakdown=breakdown, reasons=reasons)
