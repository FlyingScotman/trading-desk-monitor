"""The open currency position (ОВП, OCP) from positions, its reconciliation with the reported OCP, and the OCP
transfers (wave B2, TDM#59; ROADMAP §0 step 3). Generic mechanics only: which components the bank's OCP report
holds, the amount basis, NDFs and the transfer convention are owner decisions (DEC06, OQ-11, DEC12; OQ-04 is
decided, TDM#54) and the organization's answers live in the private adapter. Until they arrive, every such choice is a field of
``OcpPolicy`` with a **provisional** default listed in ``OPEN_DECISIONS``; the run says which ones it took.

**Lines.** Each published row of the run with an FX exposure gives one ``OcpLine`` per foreign currency (the
reporting currency has no OCP), in one component (``COMPONENTS``):

- ``cash`` — cash and to be settled: the ``cash_balances`` in force (``OcpPolicy.cash_from_balances``; the known
  balance of ``desk.cash`` per book and currency, a ledger break left out with a note) and the FX
  rows valued without core whose value date is none or within ``settle_window_bd`` business days (a balance, a
  TOD/TOM/spot deal not settled yet): the row's amount;
- ``fx_legs`` — PV of the deliverable currency legs: an FX derivative valued by core from its terms (forward, swap,
  cross) at its ``fx_delta`` (core's spot equivalent) or, with ``amount_basis`` ``nominal``, at its
  ``extra.ocp_amount``; an FX row without terms and a later value date at its amount (basis ``notional``);
- ``ndf`` — an NDF (core's ``fx_ndf``, the terms' ``ndf``, the report's product group ``fx_ndf``), amounted as the FX
  legs; only with ``include_ndf``;
- ``futures`` — an FX future (core's ``fx_future`` or the report's product group exactly ``fx_future``) at its FX delta:
  a future of the positions report at its nominal in the base currency, on a cross with its quote leg (DEC18). Any
  other future (bonds, rates, an equity or an index, a commodity, an option on a future) has no OCP line at all
  (``future_class``): its result in the currency is in the cash balances of its book;
- ``options`` — an FX option (``option`` in core's product or the product group), at its FX delta or, without core,
  the report's amount;
- ``bonds`` — a foreign-currency bond: its FX delta. A run since TDM#54 publishes it net of the bond's currency
  OCP liability (``publish.fx_liability``, OQ-04, OQ-17, TDM#266; basis ``mv_net``): the dirty MV of today less the
  dirty MV at the last OCP transfer (the previous business day) plus the day's coupons, in the currency: the FX PnL
  since that transfer, what the bond book holds before today's transfer. A bond without a liability (funding not
  configured, a problem, a book not funded on its MV) keeps its dirty MV (basis ``mv``);
- ``funding`` — the currency funding liability as a component of its own (``funding.funding_liabilities``;
  ``bond_funding_liability``, off by default): only for rows published gross (a run before TDM#54). A row already net
  of its liability (``extra.fx_liability`` computed) never gets it again: the liability is subtracted once;
- ``other`` — any other row with an FX delta (an OTC or other row in a foreign currency at the report's value);
- ``transfers`` — an OCP transfer deal (``transfer_rule``): its amount, apart from the FX legs. It is its own
  component only, never in another one, so a bond book's OCP is Σ its bonds' FX deltas + its transfer deals (a
  transfer out is negative): the day's transfer is counted once and the book keeps the residual.

**Derived OCP** per (entity, book, currency) is the sum of its lines, per component.

**Reconciliation** at the level the report has (08 §10 ``ocp``): a report unit whose scope names a book covers
that book; a unit of an entity covers the entity's books. Its rows with a ``book_id`` are compared per book, rows
without per entity over the entity's books no row names (an entity unit naming books without such rows: its other
books per book too). A currency on one side only is 0 on the other (``full_snapshot``; a covered unit without rows
is an OCP of 0 in every currency). For each (scope, currency): ``reported`` (``ocp_ccy``, signed, ``+`` long),
``derived`` by component, ``in_report`` = the components ``report_components`` says the report holds, and
``break`` = reported - in_report, ``over`` when ``|break| > tolerance_ccy``. The components outside the report are
the explained part of reported vs the full derived OCP; ``hints`` name a component (or two) whose omission or
inclusion would close a break, and a sign flip. Derived OCP of books no report unit covers is listed apart
(``outside_report``), never a break.

**Published OCP «report base + day»** (owner, 03.11.2026, TDM#531, ``published_day``, the default
``report_base_plus_day``; docs/architecture/OCP_REPORT_BASE_PLUS_DAY.md): per book and currency the report on its
date B (the entity's newest unit no older than ``report_max_age_bd`` business days, a full snapshot of the entity)
without the derivatives' future flows (private/1.7 ``derivatives_ccy``) + their PV from positions + the foreign bonds'
revaluation since B + the trades since B + the components outside the report; each line with its parts and their
contributions, and the report's derivative nominal against their PV on B (``derivatives_check``).

**Published OCP** (owner, 28.10.2026, TDM#416, ``published``, ``report_plus_outside``): where a usable report unit covers a book or an entity,
the report's figure plus the components the report does not hold (``report_components``, from the adapter's
``ocp_policy``), derived from positions; a unit older than ``report_max_age_days`` and a book no unit covers are
derived. Overlapping units publish each book once. ``gaps`` say what is missing for it to be trusted, among them a
component added from positions that the reconciliation says the report already holds (``outside_double_count``).

**Transfers** (DEC06): a deal is an OCP transfer under ``TransferRule.INTERNAL_COUNTERPARTY`` when its trade terms
name as ``counterparty_id`` the book's ``ocp_to`` or a book whose ``ocp_to`` is this book. Per book that has an
``ocp_to`` or a transfer deal, per currency: ``before`` (the book's derived OCP without the transfers),
``transferred`` (the deals), ``after`` = before + transferred and, under ``transfer_target`` ``full``, ``expected``
= -before and ``gap`` = after (what the transfer left). The monitor never invents a transfer: rate and value date
are the deals' own (``contract_rate``, ``value_date``), none when the terms do not give them.
"""

from __future__ import annotations

import math
import re
from collections import defaultdict
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import asdict, dataclass, field, replace
from datetime import date, datetime, timedelta
from decimal import Decimal
from enum import Enum
from functools import partial
from itertools import combinations
from typing import Any

from . import ocp_spot as S
from .funding import FundingLiability, OpenDecision

COMPONENTS = ("cash", "fx_legs", "ndf", "futures", "options", "bonds", "funding", "other", "transfers")
COMPONENT_TEXT = {
    "cash": "кэш и к расчёту", "fx_legs": "PV валютных ног", "ndf": "NDF", "futures": "фьючерсы",
    "options": "опционы", "bonds": "облигации", "funding": "пассив фондирования", "other": "прочее",
    "transfers": "перенос ОВП",
}
"""Component -> its name on the pages and in the run log."""

REPORT, DERIVED, DERIVED_STALE = "report", "derived", "derived_stale_report"
SOURCE_TEXT = {REPORT: "отчёт", DERIVED: "из позиций", DERIVED_STALE: "из позиций: отчёт устарел"}
"""The source of a published OCP figure (``published``) -> its name on the pages."""


class AmountBasis(str, Enum):
    SPOT_EQUIVALENT = "spot_equivalent"  # core's fx_delta: the legs' PV in the currency (discounted)
    NOMINAL = "nominal"  # extra.ocp_amount: the legs' nominal per currency


class TransferRule(str, Enum):
    INTERNAL_COUNTERPARTY = "internal_counterparty"  # the deal's counterparty is the book's ocp_to (or its source)
    NONE = "none"  # no deal is a transfer


class TransferTarget(str, Enum):
    FULL = "full"  # the transfer takes the book's whole OCP: expected = -before
    NONE = "none"  # no expectation: before, transferred and after only


class PublishedBasis(str, Enum):
    REPORT_BASE_PLUS_DAY = "report_base_plus_day"  # the report on B without derivatives + their PV + the day (TDM#531)
    REPORT_PLUS_OUTSIDE = "report_plus_outside"  # the report where it covers + the components it does not hold
    DERIVED = "derived"  # every figure from positions (before TDM#416): the report only reconciled


@dataclass(frozen=True)
class OcpPolicy:
    """Every convention of the OCP. A default is **provisional** (``OPEN_DECISIONS``): a neutral generic choice
    standing for an owner decision not taken yet; the decision (and later the private adapter) replaces it."""

    amount_basis: AmountBasis = AmountBasis.SPOT_EQUIVALENT
    include_ndf: bool = True
    report_components: frozenset[str] = frozenset(COMPONENTS)
    cash_from_balances: bool = True
    settle_window_bd: int = 2
    bond_funding_liability: bool = False
    """The liability as the ``funding`` component. Off: the run's bond rows carry it already (``publish.fx_liability``,
    TDM#54); a row net of it is skipped even when on (``compute_ocp``), so it is never subtracted twice."""
    transfer_rule: TransferRule = TransferRule.INTERNAL_COUNTERPARTY
    transfer_target: TransferTarget = TransferTarget.FULL
    tolerance_ccy: float = 1000.0
    reporting_ccy: str = "RUB"
    published: PublishedBasis = PublishedBasis.REPORT_BASE_PLUS_DAY
    """What the run publishes as the OCP (``DECIDED``; owner, 03.11.2026, TDM#531, revising 28.10.2026, TDM#416): the
    report on its date B without the derivatives' future flows + their PV + the day's changes since B
    (``published_day``); ``report_plus_outside``: the report plus the components outside it (TDM#416)."""
    report_max_age_days: int = 0
    """``report_plus_outside`` only: a report unit carried forward from a ``valid_date`` more than this many calendar
    days before the run's date is not published: its books fall back to the derived OCP (``derived_stale_report``)."""
    report_max_age_bd: int = 2
    """``report_base_plus_day`` only (owner, 27.11.2026, TDM#531): the base can be up to two business days older than
    the run's date. An older report's books use the derived OCP (``derived_stale_report``)."""

    def __post_init__(self) -> None:
        bad = set(self.report_components) - set(COMPONENTS)
        if bad:
            raise ValueError("unknown OCP components: " + ", ".join(sorted(bad)))

    def lineage(self) -> dict[str, Any]:
        d = asdict(self)
        d["report_components"] = [c for c in COMPONENTS if c in self.report_components]
        return {k: v.value if isinstance(v, Enum) else v for k, v in d.items()}


PROVISIONAL_POLICY = OcpPolicy()

OPEN_DECISIONS: tuple[OpenDecision, ...] = (
    OpenDecision("amount_basis", "OQ-11, TDM#60", "The OCP of an FX derivative: nominal or spot equivalent",
                 "spot_equivalent (core's fx_delta, as the FX delta of the run)", ("nominal",)),
    OpenDecision("include_ndf", "OQ-11, TDM#60", "Does an NDF enter the OCP",
                 "true (as every FX derivative)", ("false",)),
    OpenDecision("report_components", "TDM#37 (private adapter)", "Which components the bank's OCP report holds",
                 "all of them: every difference is a break", ("any subset of COMPONENTS",)),
    OpenDecision("cash_from_balances", "TDM#36", "Do the cash balances enter the OCP beside the FX rows of positions",
                 "true", ("false: the positions' FX rows already hold the balances",)),
    OpenDecision("settle_window_bd", "TDM#36", "Up to which value date an FX row is cash to be settled, not a forward",
                 "2 business days (TOD, TOM, spot)", ("0", "1")),
    OpenDecision("transfer_rule", "DEC06, TDM#60", "Which deals are OCP transfers",
                 "internal_counterparty (the deal's counterparty is the book's ocp_to)", ("none",)),
    OpenDecision("transfer_target", "DEC06, TDM#60", "What the evening transfer should move",
                 "full (the book's whole OCP before the transfer)", ("none",)),
    OpenDecision("tolerance_ccy", "DEC12", "OCP break threshold, units of the currency",
                 "1000 (informational, not an approved limit)", ("any",)),
    OpenDecision("report_max_age_days", "TDM#416", "How old a carried-forward OCP report may be and still be published",
                 "0 (only the report of the date; an older one: the derived OCP, said)", ("any number of days",)),
)

DECIDED: dict[str, str] = {
    "published": "OQ-18 (владелец, 04.11.2026, TDM#567; 03.11.2026, TDM#531; 28.10.2026, TDM#416)",
    "report_max_age_bd": "OQ-18 (владелец, 27.11.2026, TDM#531)",
    "bond_funding_liability": "OQ-04 (владелец, 23.10.2026, TDM#54)",
}
"""Policy fields an owner decision sets (``docs/program/DECISIONS.md``): never provisional, the private adapter's
``ocp_policy`` may still give the organisation's own value."""


@dataclass(frozen=True)
class OcpLine:
    """One currency amount of the derived OCP. ``basis``: spot_equivalent / nominal / notional / amount /
    balance / liability."""

    key: str
    component: str
    book_id: str
    entity: str
    ccy: str
    amount: float
    position_id: str | None = None
    basis: str = "amount"
    note: str = ""
    pv: float | None = None
    """The PV of the amount (core's FX delta, the spot equivalent) when ``amount`` is not it (``amount_basis``
    ``nominal``: ``amount`` is the legs' nominal); None: ``amount`` is the PV (or the only figure)."""

    def as_json(self) -> dict[str, Any]:
        return asdict(self)


def _f(x: Any) -> float | None:
    try:
        return None if x is None or x == "" else float(Decimal(str(x)))
    except (ArithmeticError, ValueError):
        return None


def _day(x: Any) -> date | None:
    if x is None or isinstance(x, date):
        return x
    try:
        return date.fromisoformat(str(x)[:10])
    except ValueError:
        return None


def add_business_days(d: date, n: int) -> date:
    """``d`` plus ``n`` weekdays (weekends only: the settlement calendars are the hub's, not needed for a window)."""
    while n > 0:
        d += timedelta(days=1)
        if d.weekday() < 5:
            n -= 1
    return d


def business_days_between(start: date, end: date, is_business_day: Callable[[date], bool] | None = None) -> int:
    """The business days in (``start``, ``end``]: 0 when ``end`` <= ``start``. ``is_business_day``: the run's calendar
    (``ocp_run``: the exchange calendar of the run, weekends outside its window); without it, weekdays."""
    f = is_business_day or (lambda d: d.weekday() < 5)
    n, d = 0, start
    while d < end:
        d += timedelta(days=1)
        n += 1 if f(d) else 0
    return n


def _truthy(x: Any) -> bool:
    return x is True or str(x).strip().lower() in ("1", "true", "yes", "y")


def terms_by_position(rows: Sequence[Mapping[str, Any]], terms: Iterable[Mapping[str, Any]]
                      ) -> dict[str, list[Mapping[str, Any]]]:
    """position_id -> its book's ``trade_terms`` rows: by ``position_id``, ``deal_id`` or the trades
    core valued it from (``extra.core.trades``)."""
    by_trade: dict[tuple[str, str], list[Mapping[str, Any]]] = defaultdict(list)
    by_pos: dict[tuple[str, str], list[Mapping[str, Any]]] = defaultdict(list)
    for t in terms:
        book = str(t["book_id"])
        by_trade[book, str(t.get("trade_id"))].append(t)
        if t.get("position_id"):
            by_pos[book, str(t["position_id"])].append(t)
    out: dict[str, list[Mapping[str, Any]]] = {}
    for r in rows:
        pid = r["position_id"]
        book = str(r["book_id"])
        ex = r.get("extra") or {}
        ids = [*((ex.get("core") or {}).get("trades") or []), (ex.get("reported") or {}).get("deal_id")]
        found = list(by_pos.get((book, pid), []))
        for i in ids:
            if i is not None:
                found += [t for t in by_trade.get((book, str(i)), []) if t not in found]
        if found:
            out[pid] = found
    return out


def transfer_partners(book: str, books: Mapping[str, Mapping[str, Any]]) -> set[str]:
    """The books an OCP transfer of ``book`` can face: its ``ocp_to`` and every book whose ``ocp_to`` it is."""
    out = {str(b) for b, m in books.items() if m.get("ocp_to") == book}
    if (to := (books.get(book) or {}).get("ocp_to")):
        out.add(str(to))
    return out


def is_transfer(row: Mapping[str, Any], terms: Sequence[Mapping[str, Any]], books: Mapping[str, Mapping[str, Any]],
                policy: OcpPolicy) -> bool:
    if policy.transfer_rule is TransferRule.NONE or not terms:
        return False
    partners = transfer_partners(row["book_id"], books)
    return bool(partners) and any(str(t.get("counterparty_id") or "") in partners for t in terms)


def _amounts(x: Mapping[str, Any] | None, policy: OcpPolicy) -> dict[str, float]:
    """A per-currency amount map without the reporting currency, none and non-finite values."""
    out = {}
    for c, v in (x or {}).items():
        f = _f(v)
        if c != policy.reporting_ccy and f is not None and math.isfinite(f):
            out[c] = f
    return out


def is_ndf(product: str, group: str, terms: Iterable[Mapping[str, Any]] = ()) -> bool:
    """An NDF by core's product (``fx_ndf`` in it), the report's product group (the word ``ndf`` in it) or its trade
    terms (``ndf``): the rule of ``derivative_kind`` (also ``valuation.positions.is_ndf_row``, TDM#616)."""
    words = set(re.split(r"[^a-z0-9]+", str(group or "").lower())) - {""}
    return "fx_ndf" in str(product or "").lower() or "ndf" in words or any(_truthy(t.get("ndf")) for t in terms)


def product_group(rep: Any) -> str:
    """The report's ``x_product_group`` of a row (``extra.reported``, its ``x_*`` flat or under ``x``), lower case;
    "" without one (as ``publish.summary.product_group``)."""
    if not isinstance(rep, Mapping):
        return ""
    pg = rep.get("x_product_group")
    if pg is None and isinstance(rep.get("x"), Mapping):
        pg = rep["x"].get("x_product_group")
    return str(pg or "").lower()


FX_FUTURE_GROUP = "fx_future"
"""The report's product group of an FX future (DEC18, TDM#588): only this group (or core's product ``fx_future``) is
an FX future in the OCP."""

PERPETUAL_FUTURE_NOTE = "бессрочный валютный фьючерс: PV = 0, дельта и ОВП по номиналу (DEC18)"

FX_FUTURE_OPTION_GROUP = "fx_future_option"
"""An option on a currency future (the adapter's FutureOptionFX): an option on a currency, as ``fx_option``."""
KNOWN_FUTURE_GROUPS = frozenset({"bond_future", "ir_future", "equity_future", "index_future", "commodity_future",
                                 "bond_future_option", "ir_future_option", "future", "future_option"})
"""The other futures groups the adapter gives (DEC18); a group with ``future`` outside them is still a future not on a
currency, said in the run's notes (a new name of the adapter)."""


def group_future_class(group: str) -> str | None:
    """``future_class`` of a product group: ``fx`` exactly ``fx_future``; ``fx_option`` exactly ``fx_future_option``
    (an option on a currency future: an option on a currency); ``other`` any other group with ``future`` in it
    (``bond_future``, ``ir_future``, ``future``, ``future_option``, any new name: the adapter gives the currency ones
    their own groups, so these are not on a currency); None no future."""
    g = (group or "").lower()
    if g == FX_FUTURE_GROUP:
        return "fx"
    if g == FX_FUTURE_OPTION_GROUP:
        return "fx_option"
    words = [w for w in re.split(r"[^a-z0-9]+", g) if w]
    return "other" if "future" in words or "futures" in words else None


def future_class(row: Mapping[str, Any]) -> str | None:
    """DEC18 (owner, 05.11.2026, TDM#588): ``fx`` for an FX future (core's product ``fx_future`` or the report's product
    group exactly ``fx_future``); ``fx_option`` for an option on one (group ``fx_future_option``: classified as an FX
    option, in ``options`` at its delta); ``other`` for every other future and option on a future (``group_future_class``):
    no nominal and no PV in the OCP, its result in a currency is in the cash balances of its book; None not a future."""
    ex = row.get("extra") or {}
    product = str((ex.get("core") or {}).get("product") or "").lower()
    if "fx_future" in product:
        return "fx"
    return group_future_class(product_group(ex.get("reported") or {}))


NON_FX_FUTURE_NOTE = ("фьючерс не на валюту: номинала и стоимости в ОВП нет, его результат в валюте — в остатках по "
                      "счетам книги (DEC18)")
NEW_FUTURE_GROUP_NOTE = "группа продукта «{group}» монитору незнакома: считается фьючерсом не на валюту (DEC18)"


def takes_ocp_amount(ex: Mapping[str, Any], amount_basis: AmountBasis | str | None) -> bool:
    """Whether the OCP takes a derivative row at its ``extra.ocp_amount`` (the nominal) and not at its FX delta: a row
    core did not value (a CCS: its exchanges still to come), an FX future (DEC18), or a core row on the nominal basis.
    ``amount_basis`` None selects the published day's derivative rules, independent of the policy's basis."""
    core = ex.get("core")
    if not core:
        return bool(ex.get("ocp_amount"))
    if "fx_future" in str(core.get("product") or "").lower():
        return True
    return amount_basis is not None and AmountBasis(amount_basis) is AmountBasis.NOMINAL


def classify(row: Mapping[str, Any], terms: Sequence[Mapping[str, Any]], books: Mapping[str, Mapping[str, Any]],
             on: date, policy: OcpPolicy) -> tuple[str | None, dict[str, float], str, str]:
    """(component, amount per currency, basis, note) of a published row; component None: no OCP (a RUB row, an
    NDF left out). An NDF (core's ``fx_ndf``, the terms' ``ndf``, the report's product group ``fx_ndf``), an option
    (``option`` in core's product or the product group) and an FX future (core's ``fx_future`` or the product group
    ``fx_future``) are components of their own, so that the adapter's ``ocp_policy`` can place each inside or outside
    the report on its own (TDM#416)."""
    ex = row.get("extra") or {}
    rep = ex.get("reported") or {}
    unconfirmed = ex.get("ocp_unconfirmed") or {}
    if unconfirmed.get("kind") == FX_FUTURE_GROUP:
        return None, {}, "none", str(unconfirmed.get("text") or "")
    if future_class(row) == "other":  # DEC18: a future not on a currency has no OCP of its own
        if not _amounts(row.get("fx_delta"), policy):
            return None, {}, "none", ""
        g = product_group(rep)
        return None, {}, "none", (NON_FX_FUTURE_NOTE if g in KNOWN_FUTURE_GROUPS or not g
                                  else f"{NON_FX_FUTURE_NOTE}; " + NEW_FUTURE_GROUP_NOTE.format(group=g))
    delta = _amounts(row.get("fx_delta"), policy)
    core = ex.get("core") or {}
    no_pv = False
    product, group = str(core.get("product") or "").lower(), product_group(rep)
    ndf = "fx_ndf" in product or group == "fx_ndf" or any(_truthy(t.get("ndf")) for t in terms)
    own = "futures" if future_class(row) == "fx" else \
        "options" if "option" in product or "option" in group else None
    kind = str(rep.get("asset_class") or "").lower()
    fx_like = row.get("instr_type") == "FX" or kind == "fx"
    vd = _day(rep.get("value_date"))
    later = vd is not None and vd > add_business_days(on, policy.settle_window_bd)
    perpetual = own == "futures" and ex.get("fx_future_state") == "perpetual"
    if perpetual:
        basis = AmountBasis.NOMINAL.value
    elif core:
        basis = AmountBasis.NOMINAL.value if "fx_future" in product else policy.amount_basis.value
        if takes_ocp_amount(ex, policy.amount_basis):
            delta = _amounts(ex.get("ocp_amount"), policy)
    elif ex.get("ocp_amount"):
        # a CCS core did not value: the foreign leg's exchanges still to come (its terms), not the report's PV, on
        # either basis: a row without a PV, as an FX row without terms
        basis, delta, no_pv = "notional", _amounts(ex["ocp_amount"], policy), True
    elif row.get("instr_type") == "BOND":
        basis = "mv_net" if _net_of_liability(row) else "mv"
    else:
        basis = "notional" if ex.get("fx_delta_basis") or (fx_like and later and (ndf or own)) else "amount"
    if not delta:
        return None, {}, basis, str(unconfirmed.get("text") or "")
    if is_transfer(row, terms, books, policy):
        return "transfers", delta, basis, "сделка переноса ОВП: контрагент — книга переноса (ocp_to)"
    if ndf and not policy.include_ndf:
        return None, {}, basis, "NDF не входит в ОВП (include_ndf = false)"
    if row.get("instr_type") == "BOND":
        return "bonds", delta, basis, ("грязная MV за вычетом валютного пассива фондирования" if basis == "mv_net"
                                       else "")
    note = PERPETUAL_FUTURE_NOTE if perpetual else "" if core or basis != "notional" else \
        "CCS не оценён ядром: обмены валютной ноги по условиям сделки, не PV" if no_pv else \
        "без условий сделки: номинал, не PV"
    if ndf:
        return "ndf", delta, basis, note
    if own:
        return own, delta, basis, note
    if core:
        return "fx_legs", delta, basis, ""
    if no_pv:
        return "fx_legs", delta, basis, note
    if fx_like:
        if not later:
            return "cash", delta, "amount", ""
        return "fx_legs", delta, "notional", "без условий сделки: номинал, не PV"
    return "other", delta, basis, ""


def _net_of_liability(row: Mapping[str, Any]) -> bool:
    """The row's FX delta is net of its currency funding liability (``publish.fx_liability``)."""
    return ((row.get("extra") or {}).get("fx_liability") or {}).get("state") == "computed"


def position_lines(rows: Sequence[Mapping[str, Any]], books: Mapping[str, Mapping[str, Any]],
                   terms: Mapping[str, Sequence[Mapping[str, Any]]], on: date, policy: OcpPolicy = PROVISIONAL_POLICY
                   ) -> tuple[list[OcpLine], dict[str, dict[str, Any]], list[str]]:
    """The OCP lines of the run's rows, per position its ``extra.ocp`` and the notes (rows left out)."""
    lines, per_pos, notes = [], {}, []
    for r in rows:
        pid = r["position_id"]
        comp, amounts, basis, note = classify(r, terms.get(pid, ()), books, on, policy)
        if comp is None:
            if note:
                notes.append(f"{pid}: {note}")
            continue
        entity = str((books.get(r["book_id"]) or {}).get("entity") or "—")
        pv = _amounts(r.get("fx_delta"), policy) if basis == AmountBasis.NOMINAL.value else {}
        for ccy, a in sorted(amounts.items()):
            if a:
                lines.append(OcpLine(pid, comp, r["book_id"], entity, ccy, a, pid, basis, note,
                                     pv.get(ccy, 0.0) if basis == AmountBasis.NOMINAL.value else None))
        per_pos[pid] = {"component": comp, "amounts": amounts, "basis": basis,
                        **({"transfer": True} if comp == "transfers" else {})}
    return lines, per_pos, notes


def cash_lines(cash_rows: Iterable[Mapping[str, Any]], policy: OcpPolicy = PROVISIONAL_POLICY
               ) -> tuple[list[OcpLine], list[str]]:
    """The ``cash_balances`` rows in force in foreign currencies as one line per (entity, book, currency): its
    *known* balance by ``desk.cash.compare`` (the same balance reported by several ledgers counts once: their common
    value). A balance whose ledgers disagree (``break``) has no known value: it is left out and said in the notes
    (conservative default of ``desk.cash``, never the larger, the smaller or the first ledger)."""
    # here, not at the top: desk.cash -> store -> settings -> funding_settings -> rules.reference imports this module
    # (a cycle when desk.settings is imported first)
    from .. import cash

    if not policy.cash_from_balances:
        return [], []
    rows = [r for r in cash_rows if r.get("ccy") and r.get("ccy") != policy.reporting_ccy
            and _f(r.get("balance_ccy")) is not None]
    lines, notes = [], []
    for b in cash.compare(rows):
        if (known := b.known) is None:
            notes.append(f"остаток {b.book_id} {b.ccy} не включён в ОВП: системы учёта расходятся ("
                         + ", ".join(b.ledgers()) + ")")
            continue
        if known:
            n = len(b.by_ledger)
            lines.append(OcpLine(f"CASH|{b.book_id}|{b.ccy}", "cash", b.book_id, b.entity, b.ccy, float(known), None,
                                 "balance", "остаток на счетах" + (f" ({n} системы учёта сходятся)" if n > 1 else "")))
    return lines, notes


def liability_lines(liabilities: Iterable[FundingLiability], policy: OcpPolicy = PROVISIONAL_POLICY
                    ) -> list[OcpLine]:
    if not policy.bond_funding_liability:
        return []
    return [OcpLine("FUND|" + x.position_id, "funding", x.book_id, x.entity, x.ccy, x.amount, x.position_id,
                    "liability", "валютный пассив фондирования бумаги")
            for x in liabilities if x.ccy != policy.reporting_ccy and x.amount]


def derive(lines: Iterable[OcpLine]) -> dict[tuple[str, str, str], dict[str, float]]:
    """(entity, book, currency) -> component -> amount."""
    out: dict[tuple[str, str, str], dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for x in lines:
        out[(x.entity, x.book_id, x.ccy)][x.component] += x.amount
    return {k: dict(v) for k, v in out.items()}


def _sum(parts: Mapping[str, float], comps: Iterable[str] | None = None) -> float:
    return math.fsum(v for c, v in parts.items() if comps is None or c in comps)


def _hints(brk: float, reported: float, in_report: float, parts: Mapping[str, float], policy: OcpPolicy
           ) -> list[str]:
    """Why a break could be: a component the report may leave out or hold, two of them, a sign flip."""
    tol = policy.tolerance_ccy
    out = []
    if in_report and abs(reported + in_report) <= tol:
        out.append("знак противоположный: отчёт, похоже, считает длинную позицию со знаком минус")
    inside = [c for c in COMPONENTS if c in policy.report_components and abs(parts.get(c, 0.0)) > tol]
    outside = [c for c in COMPONENTS if c not in policy.report_components and abs(parts.get(c, 0.0)) > tol]
    for c in inside:
        if abs(brk + parts[c]) <= tol:
            out.append(f"без слагаемого «{COMPONENT_TEXT[c]}» сходится: отчёт, похоже, его не включает")
    for c in outside:
        if abs(brk - parts[c]) <= tol:
            out.append(f"со слагаемым «{COMPONENT_TEXT[c]}» сходится: отчёт, похоже, его включает")
    if not out:
        for a, b in combinations(inside, 2):
            if abs(brk + parts[a] + parts[b]) <= tol:
                out.append(f"без слагаемых «{COMPONENT_TEXT[a]}» и «{COMPONENT_TEXT[b]}» сходится")
    return out


def derivative_nominals(x: Any) -> dict[str, float]:
    """An ``ocp`` row's ``derivatives_ccy`` (private/1.7): derivative kind (``DERIVATIVE_KINDS``) -> the signed nominal
    of the derivatives' future flows of that kind the report left out of ``ocp_ccy``, zeros kept (a key, even "0",
    says the kind is apart); ``{}`` without it, a value that is not a number left out."""
    out = {}
    for k, v in (x if isinstance(x, Mapping) else {}).items():
        f = _f(v)
        if f is not None and math.isfinite(f):
            out[str(k)] = f
    return out


DERIVATIVE_TYPES_MAX = 20
"""Per comparison at most this many report row types (``derivative_types``), the largest by size."""


def derivative_types(x: Any) -> list[dict[str, Any]]:
    """An ``ocp`` row's ``x_derivative_types`` (the adapter's, stored as is; TDM#603): per report row type and whether
    its future lines were taken out as a derivative kind (``kept`` false: in ``derivatives_ccy[kind]``) or left in
    ``ocp_ccy`` at their nominal (``kept`` true, a spot type): {type, kind, kept, lines, amount}. An entry that is not of
    that shape is left out; none: ``[]``."""
    out = []
    for e in x if isinstance(x, list) else []:
        if not isinstance(e, Mapping) or not isinstance(e.get("type"), str) or not isinstance(e.get("kept"), bool):
            continue
        a, n = _f(e.get("amount_ccy")), e.get("lines")
        if a is None or not math.isfinite(a):
            continue
        out.append({"type": e["type"][:80], "kind": str(e.get("kind") or "")[:40], "kept": e["kept"],
                    "lines": n if isinstance(n, int) and not isinstance(n, bool) else 0, "amount": a})
    return out


def _merge_types(into: dict[tuple[str, str, bool], dict[str, Any]], items: Iterable[Mapping[str, Any]],
                 sign: float = 1.0) -> None:
    for e in items:
        k = (e["type"], e["kind"], e["kept"])
        t = into.setdefault(k, {"type": e["type"], "kind": e["kind"], "kept": e["kept"], "lines": 0, "amount": 0.0})
        t["lines"] += int(sign) * e["lines"]
        t["amount"] += sign * e["amount"]


def _types_out(into: Mapping[tuple[str, str, bool], dict[str, Any]]) -> list[dict[str, Any]]:
    """Excluded (``kept`` false) first, then the largest; entries that cancelled out are left out, and so is a residue
    without lines (a book part's type outside the entity's capped list, subtracted from it: no negative rows)."""
    out = [t for t in into.values() if t["lines"] > 0]
    return sorted(out, key=lambda t: (t["kept"], -abs(t["amount"]), t["type"]))[:DERIVATIVE_TYPES_MAX]


def split_kinds(report_rows: Sequence[Mapping[str, Any]], report_units: Sequence[Mapping[str, Any]]
                ) -> dict[Any, frozenset[str]]:
    """set_id -> the derivative kinds its report file gives apart (private/1.7): a kind is apart for every unit of a
    file (``inbox_file_sha256``, else the set alone) when any row of the file has it in ``derivatives_ccy``, also for a
    unit of the file without rows."""
    file_of = {u.get("set_id"): u.get("inbox_file_sha256") or ("set", u.get("set_id")) for u in report_units}
    by_file: dict[Any, set[str]] = defaultdict(set)
    for r in report_rows:
        if isinstance(r.get("derivatives_ccy"), Mapping):
            by_file[file_of.get(r.get("_set_id"), ("set", r.get("_set_id")))] |= set(r["derivatives_ccy"])
    return {sid: frozenset(by_file.get(f, ())) for sid, f in file_of.items()}


def spot_field_files(report_rows: Sequence[Mapping[str, Any]], report_units: Sequence[Mapping[str, Any]]
                     ) -> dict[Any, bool]:
    """set_id -> whether any row of its report file has the field of the spot-type lines of a future date
    (``spot_future``, else ``x_spot_future``; TDM#807). The adapter writes it only on a row that has such lines: a file
    with the field in some row was read by an adapter that gives it (the others have none), a file with it in no row
    either has no such line or was read by an adapter that did not give them."""
    file_of = {u.get("set_id"): u.get("inbox_file_sha256") or ("set", u.get("set_id")) for u in report_units}
    seen = {file_of.get(r.get("_set_id"), ("set", r.get("_set_id"))) for r in report_rows
            if _spot_future_of(r) is not None}
    return {sid: f in seen for sid, f in file_of.items()}


def reconcile(lines: Sequence[OcpLine], report_rows: Sequence[Mapping[str, Any]],
              report_units: Sequence[Mapping[str, Any]], books: Mapping[str, Mapping[str, Any]],
              policy: OcpPolicy = PROVISIONAL_POLICY) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """(comparisons, outside_report): see the module docstring."""
    derived = derive(lines)
    entity_of = {str(b): str(m.get("entity") or "—") for b, m in books.items()}
    for e, b, _ in derived:
        entity_of.setdefault(b, e)
    rows_by_set: dict[Any, list[Mapping[str, Any]]] = defaultdict(list)
    for r in report_rows:
        rows_by_set[r.get("_set_id")].append(r)
    apart = split_kinds(report_rows, report_units)
    spot_field = spot_field_files(report_rows, report_units)
    out: list[dict[str, Any]] = []
    covered: set[str] = set()
    for u in report_units:
        scope = u.get("scope") or {}
        entity, book = scope.get("entity"), scope.get("book_id")
        rows = rows_by_set.get(u.get("set_id"), [])
        books_in = ({str(book)} if book else {b for b, e in entity_of.items() if e == str(entity)})
        covered |= books_in
        # rows with a book are compared per book; a unit of an entity whose rows have no book, per entity. A unit of
        # an entity with both kinds: its books named by a row per book, the entity's other books with the rows
        # without a book, at the entity level
        named = {str(r["book_id"]) for r in rows if r.get("book_id")}
        entity_rows = not book and any(not r.get("book_id") for r in rows)
        # private/1.7: the kinds a file gives apart are out of its ocp_ccy, their nominal in derivatives_ccy; the
        # reconciliation compares the whole report (ocp_ccy + the nominal)
        kinds = apart.get(u.get("set_id"), frozenset())
        reported: dict[tuple[str | None, str], dict[str, Any]] = {}
        for r in rows:
            ccy, a = str(r.get("ccy") or ""), _f(r.get("ocp_ccy"))
            if not ccy or a is None:
                continue
            rb = r.get("book_id") or book
            key = (str(rb) if rb else None, ccy)
            x = reported.setdefault(key, {"ocp_ccy": 0.0, "ocp_rub": None, "rate": None, "src": [], "base": 0.0,
                                          "derivatives": defaultdict(float), "types": {}, "spot": []})
            _merge_types(x["types"], derivative_types(_trade_x(r, "x_derivative_types")))
            x["spot"] += [ln.as_dict() for ln in S.spot_lines(_spot_future_of(r), ccy=ccy,
                                                              book_id=str(rb) if rb else None)]
            der = derivative_nominals(r.get("derivatives_ccy"))
            x["ocp_ccy"] += a + math.fsum(der.values())
            x["base"] += a
            for k, v in der.items():
                x["derivatives"][k] += v
            if (rub := _f(r.get("ocp_rub"))) is not None:
                x["ocp_rub"] = (x["ocp_rub"] or 0.0) + rub
            elif a:
                x["_rub_missing"] = True
            if (rr := _f(r.get("rate_rub_per_unit"))):
                x.setdefault("_rates", set()).add(rr)
            x["rate"] = rr or x["rate"]
            x["rows"] = x.get("rows", 0) + 1
            if r.get("_src"):
                x["src"].append(r["_src"])
        # rows merged under one key (two codes of one currency, TDM#601): a ₽ figure missing on one of them makes the
        # sum partial, two different rates make "the" rate none — the history then checks no false ratio (review #608)
        for x in reported.values():
            if x.pop("_rub_missing", False) and x.get("rows", 0) > 1:
                x["ocp_rub"] = None
            if len(x.pop("_rates", ())) > 1:
                x["rate"] = None
        at_of = {b: b if (book or b in named or (named and not entity_rows)) else None for b in books_in}
        books_at: dict[str | None, set[str]] = defaultdict(set)
        for b in books_in:
            books_at[at_of[b]].add(b)
        parts_by: dict[tuple[str | None, str], dict[str, float]] = defaultdict(lambda: defaultdict(float))
        for (_, b, ccy), parts in derived.items():
            if b in books_in:
                for c, v in parts.items():
                    parts_by[(at_of[b], ccy)][c] += v
        for key in sorted(set(reported) | set(parts_by), key=lambda k: (str(k[0]), k[1])):
            b, ccy = key
            parts = {c: parts_by[key][c] for c in COMPONENTS if abs(parts_by[key].get(c, 0.0)) > 0}
            rep = reported.get(key, {"ocp_ccy": 0.0, "ocp_rub": None, "rate": None, "src": [], "base": 0.0,
                                     "derivatives": {}, "types": {}, "spot": []})
            in_report = _sum(parts, policy.report_components)
            brk = rep["ocp_ccy"] - in_report
            over = abs(brk) > policy.tolerance_ccy
            out.append({
                "level": "book" if b is not None else "entity", "entity": str(entity or entity_of.get(b or "", "—")),
                "book_id": b, "ccy": ccy, "reported": rep["ocp_ccy"], "reported_base": rep["base"],
                "reported_derivatives": dict(rep["derivatives"]), "split": bool(kinds),
                "derivative_types": _types_out(rep["types"]),
                "spot_future": rep["spot"], "spot_field": spot_field.get(u.get("set_id"), False),
                "split_kinds": sorted(kinds),
                "reported_rub": rep["ocp_rub"],
                "reported_rate": rep["rate"], "in_report_file": key in reported, "src": rep["src"][:20],
                "report_rows": rep.get("rows", 0),
                "derived": _sum(parts), "components": parts, "in_report": in_report,
                "not_in_report": {c: v for c, v in parts.items() if c not in policy.report_components},
                "break": brk, "over": over,
                "hints": _hints(brk, rep["ocp_ccy"], in_report, parts, policy) if over else [],
                "set_id": u.get("set_id"), "valid_date": u.get("valid_date"), "scope": dict(scope),
                "books": sorted(books_at.get(b, set()) | ({b} if b else set())),
            })
    outside = []
    futures = _core_future_nominals(lines)
    for (e, b, ccy), parts in sorted(derived.items()):
        if b not in covered and (_sum(parts) or (b, ccy) in futures):
            outside.append({"entity": e, "book_id": b, "ccy": ccy, "derived": _sum(parts), "components": parts})
    return out, outside


def _stale(valid_date: Any, on: date, policy: OcpPolicy, is_business_day: Callable[[date], bool] | None = None
           ) -> bool:
    """A report unit too old to publish: under ``report_base_plus_day`` more than ``report_max_age_bd`` business days
    before ``on`` (``business_days_between``), else carried forward from more than ``report_max_age_days`` calendar
    days."""
    vd = _day(valid_date)
    if vd is None:
        return False
    if policy.published is PublishedBasis.REPORT_BASE_PLUS_DAY:
        return business_days_between(vd, on, is_business_day) > policy.report_max_age_bd
    return (on - vd).days > policy.report_max_age_days


def _outside(parts: Mapping[str, float], policy: OcpPolicy) -> dict[str, float]:
    return {c: v for c, v in parts.items() if c not in policy.report_components and v}


def _core_future_nominals(lines: Sequence[OcpLine]) -> dict[tuple[str, str], dict[str, float]]:
    """Validated position nominals available to a published OCP line, by book and currency."""
    out: dict[tuple[str, str], dict[str, float]] = defaultdict(dict)
    for x in lines:
        if x.component == "futures" and x.basis == "nominal" and x.position_id is not None:
            out[x.book_id, x.ccy][x.position_id] = x.amount
    return out


def published(comparisons: Sequence[Mapping[str, Any]], outside_report: Sequence[Mapping[str, Any]],
              lines: Sequence[OcpLine], on: date, policy: OcpPolicy = PROVISIONAL_POLICY
              ) -> tuple[list[dict[str, Any]], list[str]]:
    """The published OCP (owner, 28.10.2026, TDM#416): (lines, notes). A line per (entity, book or None for an
    entity-level report unit, currency): ``amount``, ``source`` and ``components``, the components outside the report
    added to it, with ``reported`` (the report's figure, or None) and ``books`` (the books whose OCP it holds).

    - A report scope (a comparison of ``reconcile``) whose unit is usable: ``reported`` + the components the report
      does not hold (``report_components``), ``source`` ``report``. A unit older than ``report_max_age_days``:
      the scope's derived OCP, ``derived_stale_report``.
    - Overlapping units (an entity unit and a unit of one of its books, TDM#214): each book is published once, by the
      scope that wins it: a usable unit before a stale one, a book's own scope before the entity's, then the newer
      ``valid_date`` and the later set. An entity-level figure is taken as the entity's total: the report figure of a
      book another scope wins is subtracted from it (said in the notes).
    - A book no report unit covers (``outside_report``): its derived OCP, ``derived``.
    - ``published`` ``derived``: every line derived (the reconciliation is unchanged)."""
    derived = derive(lines)
    futures = _core_future_nominals(lines)
    out: list[dict[str, Any]] = []
    notes: list[str] = []

    def line(entity: str, book: str | None, books: Iterable[str], ccy: str, amount: float, source: str,
             reported: float | None = None, added: Mapping[str, float] | None = None,
             valid_date: Any = None) -> None:
        books = sorted(books)
        included = {pid: n for b in books for pid, n in futures.get((b, ccy), {}).items()
                    if source != REPORT or "futures" not in policy.report_components}
        if ccy != policy.reporting_ccy and (amount or reported is not None or included):
            out.append({"entity": entity, "book_id": book, "books": books, "ccy": ccy, "amount": amount,
                        "source": source, "components": [c for c in COMPONENTS if (added or {}).get(c)],
                        "outside": {c: v for c, v in (added or {}).items() if v}, "reported": reported,
                        "valid_date": valid_date, **({"fx_future_nominals": included} if included else {})})

    if policy.published is PublishedBasis.DERIVED:
        for (e, b, ccy), parts in sorted(derived.items()):
            line(e, b, [b], ccy, _sum(parts), DERIVED)
        return out, notes
    # the scopes: (set_id, book or None) -> its comparisons per currency, its books, its unit's state
    scopes: dict[tuple[Any, str | None], dict[str, Any]] = {}
    for c in comparisons:
        sc = scopes.setdefault((c.get("set_id"), c.get("book_id")), {
            "entity": c["entity"], "book_id": c.get("book_id"), "books": set(), "by_ccy": {},
            "stale": _stale(c.get("valid_date"), on, policy), "valid_date": c.get("valid_date"),
            "set_id": c.get("set_id"), "scope": c.get("scope") or {}})
        sc["books"] |= set(c.get("books") or ([c["book_id"]] if c.get("book_id") else []))
        sc["by_ccy"][c["ccy"]] = c

    def rank(key: tuple[Any, str | None]) -> tuple:
        sc = scopes[key]
        sid = sc["set_id"] if isinstance(sc["set_id"], int) else -1
        return (not sc["stale"], sc["book_id"] is not None, _day(sc["valid_date"]) or date.min, sid)

    winner: dict[str, tuple[Any, str | None]] = {}
    for key, sc in scopes.items():
        for b in sc["books"]:
            if b not in winner or rank(key) > rank(winner[b]):
                winner[b] = key
    entity_of = {b: e for (e, b, _) in derived}
    for key, sc in sorted(scopes.items(), key=lambda kv: (str(kv[0][1]), str(kv[0][0]))):
        won = {b for b in sc["books"] if winner.get(b) == key}
        lost = sc["books"] - won
        if sc["book_id"] is not None and not won:
            continue  # the book is published by another scope
        ccys = set(sc["by_ccy"]) | {c for (_, b, c) in derived if b in won}
        if not sc["stale"]:
            ccys |= {c for b in lost if scopes[winner[b]]["book_id"] is not None for c in scopes[winner[b]]["by_ccy"]}
        if sc["stale"]:
            for ccy in sorted(ccys):
                line(sc["entity"], sc["book_id"], won, ccy,
                     math.fsum(_sum(derived.get((entity_of.get(b, sc["entity"]), b, ccy), {})) for b in won),
                     DERIVED_STALE, valid_date=sc["valid_date"])
            continue
        if lost:
            notes.append(f"часть отчёта ОВП по юрлицу {sc['entity']} считается итогом юрлица: ОВП книг "
                         + ", ".join(sorted(lost)) + " взята из их части отчёта и из итога юрлица вычтена")
        for ccy in sorted(ccys):
            c = sc["by_ccy"].get(ccy)
            reported = c["reported"] if c else 0.0
            minus = math.fsum(scopes[winner[b]]["by_ccy"][ccy]["reported"] for b in lost
                              if ccy in scopes[winner[b]]["by_ccy"] and scopes[winner[b]]["book_id"] is not None)
            added: dict[str, float] = defaultdict(float)
            for b in won:
                for k, v in _outside(derived.get((entity_of.get(b, sc["entity"]), b, ccy), {}), policy).items():
                    added[k] += v
            line(sc["entity"], sc["book_id"], won, ccy, reported - minus + math.fsum(added.values()), REPORT,
                 reported - minus if (c or minus) else None, added, sc["valid_date"])
    for x in outside_report:
        line(x["entity"], x["book_id"], [x["book_id"]], x["ccy"], x["derived"], DERIVED)
    return out, notes


def published_by_currency(lines: Iterable[Mapping[str, Any]]) -> dict[str, dict[str, Any]]:
    """currency -> {total, by_source: {source: amount}} of the published lines; under ``report_base_plus_day`` also
    ``by_part`` {term: amount} of its lines with ``parts`` (the derived ones are not in it)."""
    out: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    parts: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for x in lines:
        out[x["ccy"]][x["source"]] += x["amount"]
        for k, v in (x.get("parts") or {}).items():
            parts[x["ccy"]][k] += v
    return {c: {"total": math.fsum(v.values()), "by_source": dict(v),
                **({"by_part": dict(parts[c])} if c in parts else {})} for c, v in sorted(out.items())}


def _scope_text(scope: Mapping[str, Any] | None) -> str:
    s = scope or {}
    return f"книга {s['book_id']}" if s.get("book_id") else f"юрлицо {s['entity']}" if s.get("entity") else "весь отчёт"


GAP_LIST = 50


UNCONFIRMED_GAP = "fx_unit_unconfirmed"
"""Gap code (TDM#672): FX rows on a cross without trade terms whose currency is not the first of the pair — the unit of
their amount is not confirmed, so they have no FX delta and are not in the OCP (``valuation.fx_cross``)."""


def unconfirmed_gap(rows: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """The gap ``UNCONFIRMED_GAP`` of the run's rows with ``extra.ocp_unconfirmed``: their position ids and what is
    missing; none without such a row."""
    found = [(str(r["position_id"]), (r.get("extra") or {}).get("ocp_unconfirmed")) for r in rows]
    futures: dict[str, list[str]] = defaultdict(list)
    for pid, u in found:
        if isinstance(u, Mapping) and u.get("kind") == FX_FUTURE_GROUP:
            futures[str(u["reason"])].append(pid)
    found = [(pid, u) for pid, u in found if isinstance(u, Mapping) and u.get("kind") != FX_FUTURE_GROUP]
    out = [{"code": reason, "items": ids[:GAP_LIST],
            "text": FUTURE_GAP_TEXT[reason]} for reason, ids in sorted(futures.items())]
    if not found:
        return out
    pairs = sorted({str(u.get("pair") or "") for _, u in found} - {""})
    return out + [{"code": UNCONFIRMED_GAP, "items": [pid for pid, _ in found][:GAP_LIST],
             "text": f"позиций без условий сделки на кросс-паре ({', '.join(pairs[:5])}) не включено в ОВП по позициям: "
                     f"{len(found)}. Валюта строки отчёта не совпадает с первой валютой пары, единица номинала не "
                     "подтверждена: по позициям они войдут в ОВП после загрузки условий сделок; если книга есть в "
                     "отчёте ОВП, там может стоять номинал из отчёта"}]


FUTURE_GAP_TEXT = {
    "no_future_expiry": "валютный фьючерс без даты экспирации: в ОВП не включён",
    "no_future_pair": "валютная пара фьючерса не подтверждена: позиция в ОВП не включена",
    "no_quantity": "нет ненулевого числа контрактов: позиция фьючерса в ОВП не включена",
    "no_future_notional": "номинал валютного фьючерса не подтверждён: позиция в ОВП не включена",
    "sign_mismatch": "знаки номинала и числа контрактов расходятся: позиция фьючерса в ОВП не включена",
    "lot_mismatch": "лот фьючерса не совпадает с биржевым: позиция в ОВП не включена",
    "ambiguous_future_quote": "лотовые условия подходят нескольким контрактам: позиция фьючерса в ОВП не включена",
    "no_future_quote": "нет котировки FORTS: позиция фьючерса в ОВП не включена. "
                       "Отдельный номинал из отчёта ОВП может быть учтён с пометкой",
}


def gaps(lines: Sequence[OcpLine], report_units: Sequence[Mapping[str, Any]],
         outside_report: Sequence[Mapping[str, Any]], on: date, policy: OcpPolicy = PROVISIONAL_POLICY,
         comparisons: Sequence[Mapping[str, Any]] = (),
         is_business_day: Callable[[date], bool] | None = None) -> list[dict[str, Any]]:
    """What is missing for the published OCP to be trusted, each ``{code, text, items}``: no report unit in force
    (``no_report``), a unit too old (``stale_report``), positions in components outside the report without trade terms
    (``outside_without_terms``: their amount is a nominal, not a PV), books with an FX exposure outside every report
    unit (``books_outside_report``), and a scope whose break a component outside the report would close
    (``outside_double_count``: the report seems to hold it, so the published figure counts it twice; the composition
    in the adapter's settings is likely wrong). Nothing under ``published`` ``derived``."""
    if policy.published is PublishedBasis.DERIVED:
        return []
    out: list[dict[str, Any]] = []
    if not report_units:
        out.append({"code": "no_report", "items": [],
                    "text": "отчёта ОВП на дату нет: публикуемая ОВП — из позиций"})
    age = (f"{policy.report_max_age_bd} раб. дн." if policy.published is PublishedBasis.REPORT_BASE_PLUS_DAY
           else f"{policy.report_max_age_days} дн.")
    for u in report_units:
        if _stale(u.get("valid_date"), on, policy, is_business_day):
            vd = _day(u.get("valid_date"))
            out.append({"code": "stale_report", "items": [_scope_text(u.get("scope"))],
                        "text": f"отчёт ОВП ({_scope_text(u.get('scope'))}) от {vd:%d.%m.%Y}: старше "
                                f"{age}, ОВП его книг — из позиций" if vd else
                                f"отчёт ОВП ({_scope_text(u.get('scope'))}) устарел: ОВП его книг — из позиций"})
    no_terms = sorted({x.position_id for x in lines if x.position_id and x.component not in policy.report_components
                       and x.basis in ("notional", "amount")})
    if no_terms:
        out.append({"code": "outside_without_terms", "items": no_terms[:GAP_LIST],
                    "text": f"позиций вне отчёта ОВП без условий сделки: {len(no_terms)} (их сумма — номинал или "
                            "сумма отчёта, не PV по условиям сделки)"})
    twice = []
    for c in comparisons:
        if not c.get("over") or _stale(c.get("valid_date"), on, policy, is_business_day):
            continue  # a stale unit is not published: nothing is added to it
        for k, v in (c.get("not_in_report") or {}).items():
            if abs(v) > policy.tolerance_ccy and abs(c["break"] - v) <= policy.tolerance_ccy:
                twice.append(f"{_scope_text(c.get('scope') or {'book_id': c.get('book_id'), 'entity': c.get('entity')})}"
                             f" {c['ccy']}: {COMPONENT_TEXT[k]}")
    if twice:
        out.append({"code": "outside_double_count", "items": twice[:GAP_LIST],
                    "text": f"слагаемое вне отчёта, похоже, уже есть в отчёте ОВП: {len(twice)} ("
                            + "; ".join(twice[:5]) + (", …" if len(twice) > 5 else "") + "): в публикуемой ОВП оно "
                            "посчитано дважды — проверьте состав отчёта в настройках адаптера"})
    books = sorted({str(x["book_id"]) for x in outside_report})
    if report_units and books:
        out.append({"code": "books_outside_report", "items": books[:GAP_LIST],
                    "text": f"книг с валютной позицией вне отчёта ОВП: {len(books)} ({', '.join(books[:10])}"
                            + (", …" if len(books) > 10 else "") + "): их ОВП — из позиций"})
    return out


# ---- report_base_plus_day (owner, 03.11.2026, TDM#531) -----------------------------------------------------------

DERIVATIVE_KINDS = ("fx_forward", "fx_swap", "fx_future", "ndf", "fx_option", "swap", "other")
"""The derivative kinds of private/1.7 ``ocp.derivatives_ccy`` (TDM#531): outright FX forwards and non-spot crosses,
FX swaps, FX futures, NDFs, FX options, interest rate and cross-currency swaps with an FX exposure (``swap``), any
other derivative (``other``). The adapter maps the report's row types to them; the run classifies its positions into
them (``derivative_kind``). A spot (value date within ``settle_window_bd`` business days of the trade date) is never a
derivative."""
KIND_COMPONENT = {"fx_forward": "fx_legs", "fx_swap": "fx_legs", "fx_future": "futures", "ndf": "ndf",
                  "fx_option": "options", "swap": "fx_legs", "other": "other"}
"""A derivative kind -> the monitor's OCP component it is shown and reconciled in (``COMPONENTS``)."""
KIND_TEXT = {"fx_forward": "валютные форварды", "fx_swap": "валютные свопы", "fx_future": "валютные фьючерсы",
             "ndf": "NDF", "fx_option": "валютные опционы", "swap": "процентные и валютно-процентные свопы",
             "other": "прочие деривативы"}
DERIVATIVE_COMPONENTS = tuple(dict.fromkeys(KIND_COMPONENT.values()))
"""The components derivatives are shown in (``KIND_COMPONENT``). Not every line of them is a derivative: an ``other``
line is any FX-exposed row (an equity, a fund, a deposit), which stays in the report's base."""
OTHER_DERIVATIVE_GROUPS = ("cds", "cap", "floor", "swaption")
"""Words of the report's product group (``x_product_group``) that make a row an ``other`` derivative."""
PARTS = ("base", "balances", "derivatives", "bonds", "trades", "outside")
OcpItemsByLine = dict[int, dict[str, list[dict[str, Any]]]]
PART_TEXT = {"base": "база: отчёт ОВП без деривативов", "balances": "остатки по счетам: книги нет в отчёте ОВП",
             "derivatives": "PV деривативов", "bonds": "переоценка облигаций", "trades": "сделки после базы",
             "outside": "вне отчёта"}
"""The terms of a ``report_base_plus_day`` figure (``published_day``) -> their names on the pages."""
DERIVATIVE_SHARE_MAX = 0.95
"""DEC18 (TDM#588, «если один вклад деривативов больше заданной доли ОВП книги, книга получает пометку»): a published
line is marked (``derivative_share``) when one derivative is at least this share of the line's gross (the sum of the
sizes of all its contributions) ... Monitor defaults set in the code (no setting); changed at the owner's request. The aim
is a wrong unit (a notional read as billions), not a hedged book, whose OCP is the small rest of large opposite legs."""
DERIVATIVE_GROSS_MIN_USD = 10_000_000.0
"""... and the line's gross is at least this many US dollars (at the run's rates; a currency without a rate is not
checked). Monitor defaults set in the code (no setting); changed at the owner's request."""
CONTRIBUTIONS_MAX = 10
"""Per published line and term at most this many contributions (the largest by size), the rest summed."""
BASE_SPLIT, BASE_WHOLE, BASE_ABSENT = "without_derivatives", "with_derivatives", "book_absent"
"""``base_kind`` of a line: the report without the derivatives' future flows (private/1.7 ``derivatives_ccy``), the
report with them (an adapter before 1.7: their PV is not added), a book of a covered entity with no row (base 0)."""
def _value_dates(row: Mapping[str, Any], terms: Sequence[Mapping[str, Any]]) -> list[date]:
    """Every flow date known of a derivative: its legs' value dates (``extra.legs``), the terms' ``value_date`` and
    ``maturity_date`` (a swap's start and end), the row's ``maturity`` and the report's ``value_date`` / ``maturity_date``;
    its last flow is their latest (a swap started before B still has its flows after B)."""
    ex = row.get("extra") or {}
    rep = ex.get("reported") or {}
    out = [d for x in ex.get("legs") or () if isinstance(x, Mapping) and (d := _day(x.get("value_date")))]
    out += [d for t in terms for k in ("value_date", "maturity_date") if (d := _day(t.get(k)))]
    out += [d for x in (row.get("maturity"), rep.get("value_date"), rep.get("maturity_date")) if (d := _day(x))]
    return out


def derivative_kind(row: Mapping[str, Any], terms: Sequence[Mapping[str, Any]],
                    policy: OcpPolicy = PROVISIONAL_POLICY, component: str | None = None) -> str | None:
    """The derivative kind (``DERIVATIVE_KINDS``) of a run's row, or None when it is not a derivative, from core's
    product (``extra.core.product``), the report's product group (``fx_swap``, ``irs``, ``ois``, ``ccs``, ``ndf``, an FX
    future, an option: read before a row without terms falls back to a forward; DEC18: ``fx_future`` only for core's
    ``fx_future`` or the group exactly ``fx_future``, any other future is None, ``future_class``) and the trade terms (``product_kind``,
    ``ndf``): ``ndf``, ``fx_option``, ``fx_future``, ``fx_swap``, ``swap`` (``irs``, ``ois``, ``ccs``,
    ``cirs``), ``fx_forward`` (an outright forward, a cross, an FX row without terms whose ``classify`` ``component``
    is ``fx_legs``: a value date after the settlement window, at its notional) unless it
    is a spot (its last value date within ``settle_window_bd`` business days of its trade date), ``other`` (a row core
    valued as none of these but not a REPO, a product group of ``OTHER_DERIVATIVE_GROUPS``). An equity, a fund, a
    deposit, a bond, a REPO: None."""
    ex = row.get("extra") or {}
    core = ex.get("core") or {}
    product, group = str(core.get("product") or "").lower(), product_group(ex.get("reported") or {})
    words = set(re.split(r"[^a-z0-9]+", group)) - {""}
    kinds = {str(t.get("product_kind") or "").lower() for t in terms}
    fut = future_class(row)
    if fut == "other":  # DEC18 (TDM#588): a future on bonds, rates, an index, ... is not a currency derivative
        return None
    if fut == "fx":
        return "fx_future"
    if is_ndf(product, group, terms):
        return "ndf"
    if "option" in product or "option" in group:
        return "fx_option"
    if "fx_swap" in product or "fx_swap" in kinds or {"fx", "swap"} <= words:
        return "fx_swap"
    if any(p in product for p in ("irs", "ois", "ccs", "cirs")) or kinds & {"irs", "ois", "ccs"} \
            or words & {"irs", "ois", "ccs", "cirs"}:
        return "swap"
    if "fx_forward" in product or "fx_cross" in product or "fx_forward" in kinds or (
            not core and component == "fx_legs"):
        dates = _value_dates(row, terms)
        tds = [d for t in terms if (d := _day(t.get("trade_date")))]
        if dates and tds and max(dates) <= add_business_days(min(tds), policy.settle_window_bd):
            return None  # a spot: never a derivative
        return "fx_forward"
    if (product and "repo" not in product.split("+")) or any(w in group for w in OTHER_DERIVATIVE_GROUPS):
        return "other"
    return None


@dataclass(frozen=True)
class DerivLine:
    """One currency amount in the derivatives' term (``derivative_lines``). DEC18 uses nominal for an FX future;
    other core products use their spot equivalent independently of ``amount_basis``."""

    position_id: str
    book_id: str
    entity: str
    ccy: str
    amount: float
    kind: str
    last_flow: date | None
    basis: str
    component: str = ""
    """The position's own OCP component (``classify``): the derivatives' term takes it only when that is a derivative
    component the report holds; one outside the report is in ``outside`` (never both), a ``transfers`` or ``cash``
    one in the report's base."""
    first_trade: date | None = None
    """The earliest trade date of its terms; None: no terms."""
    valued_by_core: bool = False
    perpetual: bool = False

    @property
    def has_ocp_value(self) -> bool:
        return self.perpetual or self.valued_by_core or self.basis == "spot_equivalent"

    @property
    def in_term(self) -> bool:
        return self.component in DERIVATIVE_COMPONENTS


def derivative_lines(rows: Sequence[Mapping[str, Any]], books: Mapping[str, Mapping[str, Any]],
                     terms: Mapping[str, Sequence[Mapping[str, Any]]], on: date,
                     policy: OcpPolicy = PROVISIONAL_POLICY) -> list[DerivLine]:
    """The run's derivatives (``derivative_kind``) that enter the OCP (``classify`` gives them a component: an NDF left
    out by ``include_ndf`` has none), each currency of its PV (``fx_delta``: core's spot equivalent; a row without
    terms: its notional, basis ``notional``), its last value date, its own component (an OCP transfer deal is
    ``transfers``, a swap's spot leg ``cash``: ``in_term`` false) and its first trade date. A derivative with no FX
    amount at all is one line with ``ccy`` "" and basis ``none``: it counts for the coverage of its kind
    (``published_day``), never in an amount."""
    out = []
    for r in rows:
        pid = r["position_id"]
        t = terms.get(pid, ())
        comp, _, _, _ = classify(r, t, books, on, policy)
        kind = derivative_kind(r, t, policy, comp) if comp is not None else None
        if kind is None:
            continue
        ex = r.get("extra") or {}
        if kind == "fx_future":
            rep = ex.get("reported") or {}
            expiry = _day(rep.get("value_date") or rep.get("maturity_date") or r.get("maturity"))
            dates = [expiry] if expiry is not None else []
        else:
            dates = _value_dates(r, t)
        tds = [d for x in t if (d := _day(x.get("trade_date")))]
        last, first = (max(dates) if dates else None), (min(tds) if tds else None)
        core = bool(ex.get("core"))
        perpetual = kind == "fx_future" and ex.get("fx_future_state") == "perpetual"
        entity = str((books.get(r["book_id"]) or {}).get("entity") or "—")
        source = ex.get("ocp_amount") if takes_ocp_amount(ex, None) else r.get("fx_delta")
        amounts = {c: a for c, a in _amounts(source, policy).items() if a or perpetual}
        basis = "nominal" if kind == "fx_future" and (core or perpetual) else "spot_equivalent" if core else "notional"
        for ccy, a in sorted(amounts.items()):
            out.append(DerivLine(pid, str(r["book_id"]), entity, ccy, a, kind, last, basis, comp, first,
                                 valued_by_core=core, perpetual=perpetual))
        if not amounts:
            out.append(DerivLine(pid, str(r["book_id"]), entity, "", 0.0, kind, last, "none", comp, first))
    return out


SPOT_COMPONENTS = ("fx_legs", "ndf", "futures")
"""The components of a derivative a report line of a spot type can stand for (``spot_deals``)."""


def _code(x: Any) -> str:
    c = str(x or "").strip().upper()
    return "RUB" if c in ("RUR", "SUR") else c


def _terms_legs(t: Mapping[str, Any], policy: OcpPolicy) -> tuple[dict[str, float], date, frozenset[str]] | None:
    """The nominal per currency of a ``trade_terms`` row of an FX exchange (an outright, an NDF, a swap leg) and its
    value date: the desk's side buys (+) the base currency and pays (−) the quote, ``notional_quote`` else the base
    notional at ``contract_rate`` (the deal's or the forward's rate of its terms); the reporting currency left out.
    The third item: the currencies whose nominal the terms do not state (the rate gave it), a wider tolerance of the
    match (``ocp_spot.REL_TOL_RATE``). None: not an FX exchange or incomplete."""
    base, quote, vd = _code(t.get("base_ccy")), _code(t.get("quote_ccy")), _day(t.get("value_date"))
    side = str(t.get("side") or "").lower()
    if not base or not quote or base == quote or side not in ("buy", "sell") or vd is None:
        return None
    nb, nq, k = _f(t.get("notional_base")), _f(t.get("notional_quote")), _f(t.get("contract_rate"))
    derived: set[str] = set()
    if nb is None and nq is not None and k:
        nb = nq / k
        derived.add(base)
    if nq is None and nb is not None and k:
        nq = nb * k
        derived.add(quote)
    if nb is None or nq is None or nb <= 0 or nq <= 0 or not math.isfinite(nb) or not math.isfinite(nq):
        return None
    sign = 1.0 if side == "buy" else -1.0
    return ({c: v for c, v in ((base, sign * nb), (quote, -sign * nq)) if c != policy.reporting_ccy}, vd,
            frozenset(derived))


def _df1_why(ex: Mapping[str, Any], has_terms: bool) -> str:
    """Why a deal is at the legs' nominal (the discount factor 1): no terms, a currency the run has no curve or rate of
    (``extra.risk_missing``), or core's reason."""
    if not has_terms:
        return "нет условий сделки"
    rm = ex.get("risk_missing") if isinstance(ex.get("risk_missing"), Mapping) else {}
    ccy = str(rm.get("ccy") or "")
    if rm.get("reason") in ("no_curve", "no_curve_spot") and ccy:
        return f"нет кривой {ccy}"
    if rm.get("reason") == "no_spot" and ccy:
        return f"нет курса {ccy}"
    reason = ex.get("not_exact_reason")
    return f"сделка не оценена ({str(reason)[:60]})" if reason else "сделка не оценена"


def spot_deals(rows: Sequence[Mapping[str, Any]], books: Mapping[str, Mapping[str, Any]],
               terms: Mapping[str, Sequence[Mapping[str, Any]]], on: date, policy: OcpPolicy = PROVISIONAL_POLICY
               ) -> list[S.Deal]:
    """The FX derivatives of the run (a forward, an NDF, a cross NDF, a future: ``S.MATCH_KINDS``, in a component of
    ``SPOT_COMPONENTS`` that enters the OCP) a report line of a spot type can be matched with (TDM#693). The legs: those
    of the deal's terms (the nominal; a leg settled before ``on`` is in ``legs`` for the match, not in ``open_legs``),
    else the row's ``ocp_amount`` or FX delta (a deal without terms, a future). The dates: the terms' value and fixing
    dates and every flow date of the row (``_value_dates``). A deal core did not value whose terms are known is
    ``own_legs``: its legs at the discount factor 1, the reason in ``note``."""
    out = []
    for r in rows:
        pid = str(r["position_id"])
        t = terms.get(pid, ())
        comp, _, _, _ = classify(r, t, books, on, policy)
        if comp not in SPOT_COMPONENTS:
            continue
        kind = derivative_kind(r, t, policy, comp)
        if kind not in S.MATCH_KINDS:
            continue
        ex = r.get("extra") or {}
        legs: dict[str, float] = defaultdict(float)
        open_legs: dict[str, float] = defaultdict(float)
        dates = list(_value_dates(r, t))
        ids: list[str] = []
        parsed = [(x, p) for x in t if (p := _terms_legs(x, policy)) is not None]
        by_rate: set[str] = set()
        for x, (amounts, vd, derived) in parsed:
            by_rate |= derived
            for c, v in amounts.items():
                legs[c] += v
                if vd >= on:
                    open_legs[c] += v
            if d := _day(x.get("fixing_date")):
                dates.append(d)
            ids.append(str(x.get("trade_id")))
        trade_dates = [d for x in t if (d := _day(x.get("trade_date")))]
        legs_from = "terms"
        if not parsed:
            legs_from = "ocp_amount" if ex.get("ocp_amount") else "fx_delta"
            amounts = _amounts(ex.get("ocp_amount") or r.get("fx_delta"), policy)
            legs, open_legs = defaultdict(float, amounts), defaultdict(float, amounts)
            deal_id = (ex.get("reported") or {}).get("deal_id")
            ids = [str(i) for i in ((ex.get("core") or {}).get("trades") or [])] or ([str(deal_id)] if deal_id else [])
        for lg in ex.get("legs") or ():
            dates += [d for k in ("fixing_date", "payment_date", "value_date") if isinstance(lg, Mapping)
                      and (d := _day(lg.get(k)))]
        if not legs:
            continue
        valued = bool(ex.get("core"))
        own = bool(parsed) and not valued
        out.append(S.Deal(pid, str(r["book_id"]), kind, comp, dict(legs), dict(open_legs),
                          tuple(sorted(set(dates))), tuple(dict.fromkeys(ids)), frozenset(by_rate), own,
                          S.DF1_TEXT.format(why=_df1_why(ex, bool(parsed))) if own else "",
                          legs_from, min(trade_dates) if trade_dates else None))
    return out


@dataclass(frozen=True)
class BondMove:
    """A foreign-currency bond's revaluation since the base date B, in its currency (``publish.ocp_run``): dirty MV now
    − dirty MV on B + the coupons and principal paid in (B, t] on the quantity held on each payment date: the FX PnL
    since B, as ``publish.fx_liability`` has it since the last transfer. ``mv_base`` None: not held on B (a new
    position: its MV); ``mv_now`` None: not held now (sold or redeemed: − its MV on B)."""

    position_id: str
    book_id: str
    entity: str
    ccy: str
    mv_base: float | None
    mv_now: float | None
    paid: float = 0.0
    note: str = ""

    @property
    def amount(self) -> float:
        return (self.mv_now or 0.0) - (self.mv_base or 0.0) + self.paid


@dataclass(frozen=True)
class TradeFlow:
    """One currency leg of a trade after the base date (``trade_flows``): signed, units of the currency, + long."""

    trade_id: str
    book_id: str
    entity: str
    ccy: str
    amount: float
    leg: str
    """``fx`` (the currency bought or sold), ``cash`` (paid or received for a bond), ``security`` (the bond itself)."""
    trade_date: str | None = None
    note: str = ""
    pv_kind: str | None = None
    """The derivative kind of the position when the run's positions already hold it (dated on or after the trade): the
    trade is left out, the position's PV is in the derivatives' term (or ``outside``) whatever the report gives apart."""
    position_id: str | None = None
    asset: str = ""
    """The trade's ``asset_class`` (``fx``, ``bond``): its type on the pages (C16's drill-down, TDM#603)."""
    value_date: str | None = None
    """The trade's ``settle_date``, ISO; None: not given."""


@dataclass
class BaseDay:
    """What changed since a base date B (``publish.ocp_run`` gathers it from the store) for ``published_day``."""

    base_date: date
    run_id: int | None = None
    """The default run of B: its rows give the bonds' MV on B, its block the derivatives' PV on B. None: none."""
    bonds: list[BondMove] = field(default_factory=list)
    trades: list[TradeFlow] | None = None
    """None: no ``trades`` set on any business date of (B, D]: the trades after the base are not loaded."""
    trades_not_valued: list[str] = field(default_factory=list)
    """Trades after B whose OCP this rule does not give (an ``otc`` or ``other`` trade, an FX trade in the reporting
    currency): ``trade_id`` (``asset_class``)."""
    pv_base: dict[tuple[str, str, str], float] | None = None
    """(book, currency, component) -> the derivatives' PV on B (``derivatives_pv`` of B's run's block); None: unknown."""
    trade_rows: list[dict[str, Any]] | None = None
    """The ``trades`` rows of (B, D] as stored, when ``trades`` is None: ``compute_ocp`` turns them into ``trades``
    (``trade_flows``) once it knows which positions the run holds; None: not loaded."""
    trades_unknown_book: list[str] = field(default_factory=list)
    """Trades after B of a book the books reference lacks: ``trade_id`` (``book_id``), not counted."""
    new_positions: set[str] = field(default_factory=set)
    """Position ids the run's positions hold that a trade after B landed in (``trade_flows``)."""
    base_positions: set[str] | None = None
    """Position ids of B's run (None: no run of B): a derivative in it is not new since B, even when a trade after B
    landed in it (an FX position keyed by book, currency and value date, a core row of several trades)."""
    cash_rows: list[dict[str, Any]] | None = None
    """The ``cash_balances`` in force on B (a stock: per unit its latest valid date <= B), for a book the report on B
    lacks (DEC18: its cash on B + the trades after B); None: not read."""
    cash: list[OcpLine] | None = None
    """``cash_rows`` as OCP lines (``cash_lines``; ``compute_ocp`` makes them)."""
    cash_dates: dict[str, date] = field(default_factory=dict)
    """Book -> the newest valid date of its ``cash_rows``."""
    trades_missing_dates: tuple[date, ...] = ()
    """Business dates of (B, D] with no trades unit, including when some other dates have trades."""
    trades_last_report_ts: dict[date, datetime | None] = field(default_factory=dict)
    """Prior business dates of (B, D) with trades units and the latest known source cut time for each."""


@dataclass
class TradeLegs:
    """``trade_flows``: the legs and what was left out."""

    flows: list[TradeFlow] = field(default_factory=list)
    not_valued: list[str] = field(default_factory=list)
    unknown_book: list[str] = field(default_factory=list)


def current_trades(trades: Iterable[Mapping[str, Any]], after: date | None = None) -> list[Mapping[str, Any]]:
    """The trades after the base: one row per ``trade_id`` over the dates' files (the highest ``trade_version``, at a
    tie the later file's date), only those with ``trade_date`` after ``after`` (B: a trade of B or before is in the
    report on B, a late booking too)."""
    best: dict[str, tuple[tuple, Mapping[str, Any]]] = {}
    for t in trades:
        v = t.get("trade_version")
        key = (v if isinstance(v, int) and not isinstance(v, bool) else -1, _day(t.get("_valid_date")) or date.min)
        tid = str(t.get("trade_id"))
        if tid not in best or key >= best[tid][0]:
            best[tid] = (key, t)
    out = []
    for _, t in best.values():
        td = _day(t.get("trade_date"))
        if after is None or (td is not None and td > after):
            out.append(t)
    return out


def trade_flows(trades: Iterable[Mapping[str, Any]], books: Mapping[str, Mapping[str, Any]],
                book_dates: Mapping[str, Any], derivatives: Mapping[str, str],
                policy: OcpPolicy = PROVISIONAL_POLICY, *, after: date | None = None,
                held: Mapping[tuple[str, str], str] | None = None,
                components: Mapping[str, str] | None = None) -> TradeLegs:
    """The currency legs of the trades after the base (08 §10 ``trades``: amounts unsigned, ``side`` the direction,
    ``ccy`` the currency of the amounts; ``current_trades``: one version per trade, trade date after ``after``). Only
    legs of the components the report holds: the others come from positions (``outside``). ``book_dates``: book -> the
    valid date of its positions set in the run (a trade on or before it is in the positions); ``derivatives``:
    position_id -> its derivative kind (``derivative_lines``) for the run's derivatives; ``held``: (book, trade_id) ->
    position_id of a trade the run holds in a row of its own though the book's set is dated before the trade
    (``held_trades``: a derivative off the positions report that the switch ``off_report_derivatives`` included,
    TDM#468; a trade the INTRADAY run folded into a row, TDM#557, TDM#721): such a trade is in the positions, as that
    row, so it is not counted a second time, and its component is its row's (``components``: position_id -> its OCP
    component, the run's ``per_position``; a row without one, the trade's own date decides).

    - ``fx``: the currency bought (+) or sold (−), ``amount_ccy``; a trade settling within ``settle_window_bd`` is
      ``cash``, a later one ``fx_legs`` (its nominal: the PV of a deal at inception); a held trade is its row's
      component (the run's date, not the trade's, decides whether the row is a spot). When the run's positions already
      hold it as a derivative (its book's set dated on or after the trade, or a row holds it) the leg carries its kind
      (``pv_kind``): ``published_day`` leaves it out only where that kind is in the derivatives' PV (the report gives
      it apart);
    - ``bond``: the cash paid (−) or received (+), ``amount_ccy`` + ``accrued_ccy`` (``cash``), and the bond at that
      value (``security``, ``bonds``) unless the run's positions already hold the trade (its book's positions are dated
      on or after the trade, or a row holds it): then the bond, bought or sold, is in the bonds' revaluation (a bond
      sold out: − its MV on B there, never again here);
    - ``otc``, ``other``, an FX trade in the reporting currency: not valued here (``not_valued``); a trade of a book the
      books reference lacks: ``unknown_book``.

    A cancelled trade and a trade in the reporting currency (a RUB bond) have no OCP."""
    res = TradeLegs()
    for t in current_trades(trades, after):
        if str(t.get("status") or "live") != "live":
            continue
        tid, book = str(t.get("trade_id")), str(t.get("book_id"))
        if book not in books:
            res.unknown_book.append(f"{tid} ({book})")
            continue
        kind, ccy = str(t.get("asset_class") or "").lower(), str(t.get("ccy") or "").upper()
        amt, acc = _f(t.get("amount_ccy")), _f(t.get("accrued_ccy")) or 0.0
        sign = -1.0 if str(t.get("side")) == "sell" else 1.0
        entity = str((books.get(book) or {}).get("entity") or "—")
        td, bd = _day(t.get("trade_date")), _day(book_dates.get(book))
        in_positions = bd is not None and td is not None and bd >= td
        pid = str(t.get("position_id"))
        is_held = (book, tid) in (held or {})
        if is_held:
            in_positions, pid = True, held[(book, tid)]  # type: ignore[index]
        sd = _day(t.get("settle_date"))
        mk = partial(TradeFlow, trade_id=tid, book_id=book, entity=entity, ccy=ccy,
                     trade_date=td.isoformat() if td else None, position_id=pid, asset=kind,
                     value_date=sd.isoformat() if sd else None)
        if kind == "bond":
            if not ccy or ccy == policy.reporting_ccy or amt is None:
                continue
            value = sign * (abs(amt) + abs(acc))
            if "cash" in policy.report_components:
                out_note = "оплата бумаги" if sign > 0 else "выручка от продажи бумаги"
                res.flows.append(mk(amount=-value, leg="cash", note=out_note))
            if "bonds" in policy.report_components and not in_positions:
                res.flows.append(mk(amount=value, leg="security",
                                    note="бумага по цене сделки: позиций после сделки ещё нет"))
        elif kind == "fx" and (fut := _trade_future(t)) is not None:
            # DEC18 (TDM#588): a future on bonds, rates, an index, ... has no OCP; an FX future its nominal in the base
            # currency, as the positions give it (component ``futures``: from positions when the report lacks it)
            if fut == "other" or "futures" not in policy.report_components:
                continue
            base, nominal = _future_nominal(t, ccy, amt)
            if base is None or nominal is None or base == policy.reporting_ccy:
                res.not_valued.append(f"{tid} (fx_future)")
                continue
            res.flows.append(TradeFlow(tid, book, entity, base, sign * abs(nominal), "fx",
                                       td.isoformat() if td else None,
                                       "валютный фьючерс: номинал в базовой валюте",
                                       derivatives.get(pid) if in_positions else None, pid, kind,
                                       sd.isoformat() if sd else None))
        elif kind == "fx":
            if not ccy or ccy == policy.reporting_ccy or amt is None:
                res.not_valued.append(f"{tid} ({kind})")
                continue
            fwd = sd is not None and td is not None and sd > add_business_days(td, policy.settle_window_bd)
            # a held trade is the component of its row: the row is classified by the run's date, the trade by its own
            comp = (components or {}).get(pid) if is_held else None
            if (comp or ("fx_legs" if fwd else "cash")) not in policy.report_components:
                continue  # outside the report: from positions
            res.flows.append(mk(amount=sign * abs(amt), leg="fx",
                                note="срочная сделка: номинал (PV при заключении)" if fwd else "",
                                pv_kind=derivatives.get(pid) if in_positions else None))
        else:
            res.not_valued.append(f"{tid} ({kind or '—'})")
    return res


def _trade_x(t: Mapping[str, Any], key: str) -> Any:
    """A row's raw ``x_*`` field (``trades``, ``ocp``), flat or under ``x``."""
    if t.get(key) is not None:
        return t[key]
    return t["x"].get(key) if isinstance(t.get("x"), Mapping) else None


def _spot_future_of(r: Mapping[str, Any]) -> Any:
    """The lines of an ``ocp`` row of a spot type with a future value date (TDM#693): the contract's field
    ``spot_future`` (private/1.9; it makes the row's revision, so a report read again with it is a new one), else the
    ``x_spot_future`` an adapter 0.9.14 gives (a transition: the field of the contract wins when the row has it)."""
    return r["spot_future"] if r.get("spot_future") is not None else _trade_x(r, "x_spot_future")


def _trade_future(t: Mapping[str, Any]) -> str | None:
    """``group_future_class`` of a ``trades`` row (its ``x_product_group``); an option on a currency future is a trade
    as an FX option (None: the FX rule)."""
    c = group_future_class(str(_trade_x(t, "x_product_group") or ""))
    return None if c == "fx_option" else c


def _future_nominal(t: Mapping[str, Any], ccy: str, amt: float | None) -> tuple[str | None, float | None]:
    """(base currency, nominal in it) of an FX future trade: the trade's own base currency (``x_prim_cur`` /
    ``x_base_ccy``) when given, else its ``ccy``; an amount in another currency than the base is turned into the base
    at the trade's ``fx_rate`` (quote per base), else unknown (None)."""
    base = str(_trade_x(t, "x_prim_cur") or _trade_x(t, "x_base_ccy") or ccy or "").upper() or None
    if amt is None or base is None:
        return base, None
    if base == ccy:
        return base, amt
    rate = _f(t.get("fx_rate"))
    return (base, amt / rate) if rate else (base, None)


def _unit_entity(u: Mapping[str, Any], entity_of: Mapping[str, str]) -> str:
    s = u.get("scope") or {}
    return str(s.get("entity") or entity_of.get(str(s.get("book_id") or ""), "—"))


def carried_units(units: Sequence[Mapping[str, Any]], entity_of: Mapping[str, str], on: date,
                  policy: OcpPolicy = PROVISIONAL_POLICY, is_business_day: Callable[[date], bool] | None = None
                  ) -> tuple[dict[str, date], list[Mapping[str, Any]]]:
    """(entity -> its base date B, the units not in the base). The report on B is a full snapshot of its entity
    (``report_base_plus_day``, TDM#531): B is the newest ``valid_date`` of the entity's units no older than
    ``report_max_age_bd``, and a unit of the entity of an older date is not in the base. Such a unit is in force only
    because the source ``covers`` ``listed`` carries a book's last unit forward when the book drops out of a later
    report (a book closed, an automatic book whose code now maps to another book): its book has 0 in the base, never
    its old figure."""
    base: dict[str, date] = {}
    for u in units:
        vd = _day(u.get("valid_date"))
        if vd is not None and not _stale(vd, on, policy, is_business_day):
            e = _unit_entity(u, entity_of)
            base[e] = max(base.get(e, vd), vd)
    old = [u for u in units if (e := _unit_entity(u, entity_of)) in base
           and (_day(u.get("valid_date")) or date.min) < base[e]]
    return base, old


def _bounded(items: list[dict[str, Any]]) -> dict[str, Any]:
    """A term's contributions: the ``CONTRIBUTIONS_MAX`` largest by size, the rest summed (``rest``: count, amount)."""
    items = sorted(items, key=lambda x: -abs(x["amount"]))
    head, rest = items[:CONTRIBUTIONS_MAX], items[CONTRIBUTIONS_MAX:]
    return {"items": head, "rest": {"count": len(rest), "amount": math.fsum(x["amount"] for x in rest)} if rest else None}


def _iso(x: Any) -> str | None:
    d = _day(x)
    return d.isoformat() if d else None


def _nominal_ok(kind: str, policy: OcpPolicy, outside_kinds: set[str]) -> bool:
    """The report's nominal of a kind apart may stand in for its PV: its component is held by the report, no position
    of the kind is counted outside the report, and it is not an NDF while ``include_ndf`` is off."""
    return (KIND_COMPONENT[kind] in policy.report_components and kind not in outside_kinds
            and not (kind == "ndf" and not policy.include_ndf))


def published_day(comparisons: Sequence[Mapping[str, Any]], outside_report: Sequence[Mapping[str, Any]],
                  lines: Sequence[OcpLine], on: date, policy: OcpPolicy = PROVISIONAL_POLICY, *,
                  books: Mapping[str, Mapping[str, Any]] | None = None, units: Sequence[Mapping[str, Any]] = (),
                  days: Mapping[date, BaseDay] | None = None,
                  is_business_day: Callable[[date], bool] | None = None, derivs: Sequence[DerivLine] = (),
                  rates: Mapping[str, float] | None = None, cash_dates: Mapping[str, date] | None = None,
                  expired_futures: Mapping[tuple[str, str], Sequence[tuple[date, float | None]]] | None = None,
                  unconfirmed_futures: set[tuple[str, str]] | None = None,
                  excluded_futures: set[tuple[str, str]] | None = None,
                  spot: Sequence[S.Deal] = (), items_by_line: OcpItemsByLine | None = None
                  ) -> tuple[list[dict[str, Any]], list[str], list[dict[str, Any]], set[str]]:
    """The published OCP under ``report_base_plus_day`` (owner, 03.11.2026, TDM#531): (lines, notes, gaps, the books a
    report covers). Per (entity, book or None for an entity-level unit, currency), B the unit's ``valid_date``:

        amount = base + derivatives + bonds + trades + outside

    - ``base``: the report's ``ocp_ccy`` on B. A derivative kind a report file gives apart (private/1.7
      ``derivatives_ccy``, ``split_kinds``) is out of it; any other kind stays in it at its nominal and gets no PV (an
      adapter before 1.7: every kind; gap ``report_without_derivatives_split``). The report on B is a
      full snapshot of its entity: a book of an entity with a usable unit but no unit of its own on the entity's B has
      base 0 (``base_kind`` ``book_absent``), also when an older unit of the book is still in force, carried forward by
      ``covers`` ``listed`` (``carried_units``; gap ``carried_forward_unit``);
    - ``derivatives``: for each kind apart whose component the report holds, the PV (``derivative_lines``: core's FX
      delta, whatever ``amount_basis``) of every position of that kind with a value date after B; a kind apart with a
      nominal but no such position in the scope, or none of them with a PV (no terms bound, not valued by core): that
      nominal, marked (``fallback``; ``no_pv`` too in the second case; an NDF never when ``include_ndf`` is off). Some
      of them with a PV: the PV of those and the notional of the others, marked (``partial_pv``). A book absent from the report adds every kind. Rows that are not derivatives (``other`` equities, funds,
      deposits, spots) never enter it;
    - ``spot`` (TDM#693): a report line of a spot type with a future value date (the row's ``spot_future``, private/1.9, else
      an adapter 0.9.14's ``x_spot_future``) that
      matches a forward, an NDF or a future of the same book (``ocp_spot.match``: currency and nominal of a leg, a date
      within five business days) is **always** taken out of the base (a negative item ``report_spot_future``), and the
      deal's own exposure stands in its place: its PV where the kind's rule gives it, else its derivative lines, else,
      for a deal core did not value whose terms are known, the legs' nominal at the discount factor 1 (marked, e.g.
      «нет кривой EUR: дисконт-фактор 1»), in ``derivatives``. A deal whose component the report does not hold is in
      ``outside`` already (a deal not valued, with terms: its matched currency's leg at the discount factor 1
      replaces ``outside``). The replacement is by (position, currency): an unmatched leg of a matched deal keeps
      its kind's rule (gap ``spot_future_partial``). An unmatched line stays in the base. The line's ``spot_future`` says what was taken out, what
      was not matched and what was taken at the discount factor 1;
    - ``bonds``: the revaluation of the foreign-currency bonds since B (``BaseDay.bonds``) when the report holds
      ``bonds``;
    - ``trades``: the trades after B (``BaseDay.trades``), but a derivative the positions already hold where its kind
      is apart (its PV is in ``derivatives``); missing business dates in (B, D] raise ``trades_not_loaded``;
    - ``outside``: the components the report does not hold, from positions, as ``report_plus_outside``.

    The run on B itself has no bonds' revaluation and no trades: the report without derivatives + their PV. A unit
    more than ``report_max_age_bd`` business days old is not a base: its books are derived (``derived_stale_report``).
    Overlapping units publish each book once, as ``published``. Each line has ``parts`` (term -> amount, their sum is
    ``amount``) and ``contributions`` (term -> the largest items, position, trade or report unit with its amount, and
    the rest), ``base_date``, ``set_id``, ``base_kind`` and ``excluded`` (TDM#603: per kind the report gives apart, its
    nominal out of the base against the PV the positions add for it, ``diff`` the rest) and ``derivative_types`` (the
    report's row types behind it, the adapter's ``x_derivative_types``: taken out as a kind, or a spot kept at its
    nominal). ``rates``: RUB per unit of the run (the size check of
    ``derivative_share``, DEC18); ``cash_dates``: book -> the valid date of its cash balances of the run (a book absent
    from the report on the run of B itself)."""
    derived = derive(lines)
    futures = _core_future_nominals(lines)
    by_bc: dict[tuple[str, str], list[OcpLine]] = defaultdict(list)
    for x in lines:
        by_bc[(x.book_id, x.ccy)].append(x)
    by_kind: dict[tuple[str, str], list[DerivLine]] = defaultdict(list)
    for d in derivs:
        by_kind[(d.ccy, d.kind)].append(d)  # ccy "": a derivative with no amount (its kind's coverage only)
    by_pos_ccy: dict[tuple[str, str], list[DerivLine]] = defaultdict(list)
    for d in derivs:
        if d.ccy:
            by_pos_ccy[(d.position_id, d.ccy)].append(d)
    entity_of = {str(b): str(m.get("entity") or "—") for b, m in (books or {}).items()}
    for e, b, _ in derived:
        entity_of.setdefault(b, e)
    unit_of = {u.get("set_id"): u for u in units}
    days = days or {}
    out: list[dict[str, Any]] = []
    notes: list[str] = []
    issues: dict[str, list[str]] = defaultdict(list)

    def stale(vd: Any) -> bool:
        return _stale(vd, on, policy, is_business_day)

    # per entity its base date B; a unit carried forward from before B is not in the base (``carried_units``)
    newest, carried = carried_units(units, entity_of, on, policy, is_business_day)
    carried_sets = {u.get("set_id") for u in carried}
    for u in carried:
        vd = _day(u.get("valid_date"))
        issues["carried_forward_unit"].append(f"{_scope_text(u.get('scope'))}: последняя строка отчёта от "
                                              f"{vd:%d.%m.%Y}, в базу не входит" if vd else _scope_text(u.get("scope")))
    scopes: dict[tuple[Any, str | None], dict[str, Any]] = {}
    for c in comparisons:
        if c.get("set_id") in carried_sets:
            continue
        sc = scopes.setdefault((c.get("set_id"), c.get("book_id")), {
            "entity": c["entity"], "book_id": c.get("book_id"), "books": set(), "by_ccy": {},
            "stale": stale(c.get("valid_date")), "valid_date": c.get("valid_date"), "set_id": c.get("set_id"),
            "scope": c.get("scope") or {}, "kinds": set(), "absent": False})
        sc["books"] |= set(c.get("books") or ([c["book_id"]] if c.get("book_id") else []))
        sc["by_ccy"][c["ccy"]] = c
        sc["kinds"] |= set(c.get("split_kinds") or ())
    # the report covers its entity: the books of an entity with a usable unit and no unit of their own on its base
    # date have base 0
    unit_books: set[str] = set()
    for u in units:
        if u.get("set_id") in carried_sets:
            continue
        s = u.get("scope") or {}
        e = _unit_entity(u, entity_of)
        unit_books |= {str(s["book_id"])} if s.get("book_id") else {b for b, x in entity_of.items() if x == e}
    for b, e in sorted(entity_of.items()):
        if e in newest and b not in unit_books:
            scopes[(None, b)] = {"entity": e, "book_id": b, "books": {b}, "by_ccy": {}, "stale": False,
                                 "valid_date": newest[e], "set_id": None, "scope": {"entity": e, "book_id": b},
                                 "kinds": set(DERIVATIVE_KINDS), "absent": True}

    def rank(key: tuple[Any, str | None]) -> tuple:
        sc = scopes[key]
        sid = sc["set_id"] if isinstance(sc["set_id"], int) else -1
        return (not sc["stale"], sc["book_id"] is not None, _day(sc["valid_date"]) or date.min, sid)

    winner: dict[str, tuple[Any, str | None]] = {}
    for key, sc in scopes.items():
        for b in sc["books"]:
            if b not in winner or rank(key) > rank(winner[b]):
                winner[b] = key

    def line(sc: Mapping[str, Any], won: Iterable[str], ccy: str, amount: float, source: str, *,
             items: dict[str, list[dict[str, Any]]] | None = None, **kw: Any) -> None:
        if ccy != policy.reporting_ccy and (amount or kw.get("reported") is not None or kw.get("fx_future_nominals")):
            if items_by_line is not None and items is not None:
                items_by_line[len(out)] = items
            out.append({"entity": sc["entity"], "book_id": sc["book_id"], "books": sorted(won), "ccy": ccy,
                        "amount": amount, "source": source, "components": kw.pop("components", []),
                        "outside": kw.pop("outside", {}), "reported": kw.pop("reported", None),
                        "valid_date": sc["valid_date"], **kw})

    for key, sc in sorted(scopes.items(), key=lambda kv: (str(kv[0][1]), str(kv[0][0]))):
        won = {b for b in sc["books"] if winner.get(b) == key}
        lost = sc["books"] - won
        if sc["book_id"] is not None and not won:
            continue  # the book is published by another scope
        b0 = _day(sc["valid_date"])
        day = days.get(b0) if b0 is not None and b0 < on else None
        ccys = set(sc["by_ccy"]) | {c for (_, b, c) in derived if b in won}
        if sc["stale"]:
            for ccy in sorted(ccys):
                included = {pid: n for b in won for pid, n in futures.get((b, ccy), {}).items()}
                line(sc, won, ccy, math.fsum(_sum(derived.get((entity_of.get(b, sc["entity"]), b, ccy), {}))
                                             for b in won), DERIVED_STALE,
                     **({"fx_future_nominals": included} if included else {}))
            continue
        lost_keys = sorted({winner[b] for b in lost if scopes[winner[b]]["book_id"] is not None}, key=str)
        ccys |= {c for k in lost_keys for c in scopes[k]["by_ccy"]}
        if day is not None:
            ccys |= {m.ccy for m in day.bonds if m.book_id in won} | {t.ccy for t in day.trades or ()
                                                                      if t.book_id in won}
            if sc["absent"]:
                ccys |= {x.ccy for x in day.cash or () if x.book_id in won}
        # TDM#693: the report's spot-type lines with a future date, matched with the deals of the scope's books
        spot_in = [S.SpotLine.of(d) for c_ in sc["by_ccy"].values() for d in c_.get("spot_future") or ()]
        allowed = [d for d in spot if d.book_id in won]
        sm = S.match(spot_in, allowed, is_business_day) if spot_in and allowed else \
            S.Result(unmatched=[S.Unmatched(x, "no_deal") for x in spot_in])
        sm_deals = sm.deals()
        # the replacement goes by pair (position, currency): only the leg a report line was matched on is replaced; the
        # other legs of the deal are counted as before (and said: ``spot_future_partial``)
        matched_keys = {(m.deal.position_id, m.line.ccy) for m in sm.matched}
        own_keys = {(d.position_id, c_) for d in sm_deals if d.own_legs for c_ in d.open_legs
                    if (d.position_id, c_) in matched_keys}
        ccys |= {c_ for _, c_ in own_keys}
        if lost:
            notes.append(f"часть отчёта ОВП по юрлицу {sc['entity']} считается итогом юрлица: ОВП книг "
                         + ", ".join(sorted(lost)) + " взята из их части отчёта и из итога юрлица вычтена")
        where = f"книга {sc['book_id']}" if sc["absent"] else _scope_text(sc["scope"] or {"book_id": sc["book_id"]})
        for d in sm_deals:
            missing = sorted(c_ for c_ in d.legs if (d.position_id, c_) not in matched_keys)
            if missing:
                issues["spot_future_partial"].append(
                    f"{where}: сделка {', '.join(d.trade_ids) or d.position_id}: нога "
                    + ", ".join(missing) + " не найдена в отчёте")
        # the kinds whose PV this scope adds: those its report gives apart (a book absent from it: every kind), whose
        # component the report holds (one outside it is in ``outside``)
        kinds = set(sc["kinds"])
        split = bool(sc["kinds"])
        if not split:
            issues["report_without_derivatives_split"].append(f"{where} (отчёт от {b0:%d.%m.%Y})" if b0 else where)
        if b0 is not None and b0 < on:
            if business_days_between(b0, on, is_business_day) > 1:
                issues["base_older"].append(f"{where} от {b0:%d.%m.%Y}")
            missing = day.trades_missing_dates if day is not None else ()
            if day is None or day.trades is None or missing:
                dates = ", ".join(f"{d:%d.%m.%Y}" for d in missing)
                issues["trades_not_loaded"].append(f"{where}: нет выгрузки за {dates}" if dates else where)
            if "bonds" in policy.report_components and (day is None or day.run_id is None):
                issues["no_base_run"].append(f"{where}: {b0:%d.%m.%Y}")
            if day is not None:
                issues["trades_not_valued"] += day.trades_not_valued
                issues["trades_unknown_book"] += day.trades_unknown_book
        unit = unit_of.get(sc["set_id"]) or {}
        for ccy in sorted(ccys):
            if ccy == policy.reporting_ccy:
                continue
            c = sc["by_ccy"].get(ccy)
            items: dict[str, list[dict[str, Any]]] = {p: [] for p in PARTS}
            figure = "reported_base"  # ocp_ccy: without the kinds the report gives apart, with every other one
            if c:
                items["base"].append({"kind": "report", "set_id": sc["set_id"], "valid_date": _iso(sc["valid_date"]),
                                      "file": unit.get("file_name"), "book_id": sc["book_id"],
                                      "rows": c.get("report_rows"), "amount": c.get(figure, c["reported"])})
            for m in sm.matched:
                if m.line.ccy == ccy:
                    items["base"].append({
                        "kind": "report_spot_future", "book_id": m.line.book_id or sc["book_id"], "amount": -m.line.amount,
                        "value_date": _iso(m.line.value_date), "pair": m.line.pair, "src": m.line.src,
                        "position_id": m.deal.position_id, "trade_ids": list(m.deal.trade_ids),
                        "note": "строка отчёта спот-типа с будущей датой: вынесена из базы, вместо неё — сделка"})
            nominal: dict[str, float] = defaultdict(float, (c or {}).get("reported_derivatives") or {})
            types: dict[tuple[str, str, bool], dict[str, Any]] = {}
            _merge_types(types, (c or {}).get("derivative_types") or ())
            for k in lost_keys:
                lc = scopes[k]["by_ccy"].get(ccy)
                if lc:
                    _merge_types(types, lc.get("derivative_types") or (), -1.0)
                    items["base"].append({"kind": "report_part", "set_id": scopes[k]["set_id"],
                                          "book_id": scopes[k]["book_id"], "amount": -lc.get(figure, lc["reported"]),
                                          "note": "книга со своей частью отчёта: вычтена из итога юрлица"})
                    for k, v in (lc.get("reported_derivatives") or {}).items():
                        nominal[k] -= v
            fallback, partial, no_pv = [], [], []
            in_pv: set[str] = set()  # derivatives whose whole PV this line counts (the term or outside)
            new = day.new_positions if day is not None else set()
            base_pos = day.base_positions if day is not None else None
            mine = [x for k in DERIVATIVE_KINDS for c_ in (ccy, "") for x in by_kind.get((c_, k), ())
                    if x.book_id in won]
            # a derivative whose own component is outside the report is in ``outside`` (whole), never here too
            outside_kinds = {x.kind for x in mine if x.component not in policy.report_components}
            expired = [n for b in won for expiry, n in (expired_futures or {}).get((b, ccy), ())
                       if b0 is not None and b0 <= expiry <= on]
            suspect = any((b, ccy) in (unconfirmed_futures or ()) or (b, "") in (unconfirmed_futures or ()) for b in won)
            for k in DERIVATIVE_KINDS:
                report_nominal_ok = _nominal_ok(k, policy, outside_kinds) and (
                    k != "fx_future" or not (expired or suspect))
                term = [x for x in by_kind.get((ccy, k), ()) if x.book_id in won and x.in_term
                        and x.component in policy.report_components and (x.position_id, ccy) not in own_keys]
                if k not in kinds:
                    # not apart: its nominal stays in the base. A derivative traded after B that the positions hold
                    # is added only when it is new since B (not in B's run, or every trade of its terms after B);
                    # one that already held trades before B keeps its after-B trade at its nominal (``trades``)
                    pv = [x for x in term if x.position_id in new and (
                        (base_pos is not None and x.position_id not in base_pos)
                        or (x.first_trade is not None and b0 is not None and x.first_trade > b0))]
                else:
                    pv = [x for x in term if x.last_flow is None or b0 is None or x.last_flow > b0]
                    issues["derivatives_unknown_last_flow"] += [x.position_id for x in pv
                                                                if x.last_flow is None and not x.perpetual]
                    # coverage: positions of the kind valued at their notional (no terms) or with no amount at all
                    # (only those with flows still to come: ``pv``, and the ones with no amount at all; a position
                    # whose last flow is not after B is not in ``pv`` and is no gap)
                    unvalued = {x.position_id for x in mine if x.kind == k and x.in_term and x.basis == "none"}
                    held = {x.position_id for x in pv} | unvalued
                    bare = {x.position_id for x in pv if not x.has_ocp_value} | unvalued
                    if pv and bare:
                        (no_pv if bare >= held else partial).append(k)
                        # no position of the kind has a PV (no terms bound, core did not value it): the report's
                        # nominal of the kind in this currency, marked, instead of the positions' notionals or zeros
                        # (the owner, 03.11.2026); without such a nominal, the positions' own notionals, marked
                        to_nominal = bare >= held and bool(nominal.get(k)) and report_nominal_ok
                        if not to_nominal:  # with the nominal the gap is «номинал отчёта» (below), not this one too
                            issues["derivatives_partial_pv"].append(
                                f"{where} {ccy}: {KIND_TEXT[k]} ("
                                + ("PV нет ни у одной позиции" if bare >= held else
                                   f"{len(bare)} из {len(held)} позиций без PV") + ")")
                        if to_nominal:
                            pv = []
                in_pv |= {x.position_id for x in pv}
                if pv:
                    items["derivatives"] += [{"kind": "position", "position_id": x.position_id, "book_id": x.book_id,
                                              "derivative": k, "component": x.component, "basis": x.basis,
                                              "last_flow": _iso(x.last_flow), "amount": x.amount,
                                              **({"note": PERPETUAL_FUTURE_NOTE} if x.perpetual else
                                                 {"note": "сделка после базы"} if k not in kinds else {}),
                                              **({"marker": "номинал позиции, PV нет"}
                                                 if not x.has_ocp_value else {})}
                                             for x in pv]
                elif k in kinds and nominal.get(k) and report_nominal_ok:
                    items["derivatives"].append({"kind": "report_nominal", "derivative": k,
                                                 "component": KIND_COMPONENT[k], "set_id": sc["set_id"],
                                                 "book_id": sc["book_id"], "amount": nominal[k],
                                                 "marker": "номинал, PV нет"})
                    fallback.append(k)
                    issues["derivatives_nominal_fallback"].append(f"{where} {ccy}: {KIND_TEXT[k]}")
                if k == "fx_future" and k in kinds and nominal.get(k) and expired and not any(x.has_ocp_value for x in pv):
                    # A mixed aggregate cannot identify the expired legs. Use any live positions already found.
                    known = [n for n in expired if n is not None]
                    if term or len(known) != len(expired) or not math.isclose(
                            nominal[k], math.fsum(known), abs_tol=1e-6):
                        issues["expired_future_report_nominal"].append(f"{where} {ccy}")
            in_pv |= {x.position_id for x in mine if x.component not in policy.report_components}
            # TDM#693: the exposure of each deal matched with a report line, once (a deal in the PV term above, or whose
            # component is outside the report, is counted there)
            at_df1: list[dict[str, Any]] = []
            for d in sm_deals:
                got: list[dict[str, Any]] = []
                last = _iso(max(d.dates)) if d.dates else None
                if (d.position_id, ccy) not in matched_keys:
                    continue
                if d.own_legs:
                    if amt := d.open_legs.get(ccy):
                        got.append({"kind": "position", "position_id": d.position_id, "book_id": d.book_id,
                                    "component": KIND_COMPONENT[d.kind], "basis": "nominal_df1", "last_flow": last,
                                    "amount": amt, "marker": d.note})
                        at_df1.append({"position_id": d.position_id, "trade_ids": list(d.trade_ids), "amount": amt,
                                       "note": d.note})
                elif d.position_id not in in_pv and d.component in policy.report_components:
                    got = [{"kind": "position", "position_id": d.position_id, "book_id": d.book_id,
                            "component": x.component, "basis": x.basis, "last_flow": _iso(x.last_flow),
                            "amount": x.amount,
                            **({"marker": "номинал позиции, PV нет"} if not x.has_ocp_value else {})}
                           for x in by_pos_ccy.get((d.position_id, ccy), ())]
                for g in got:
                    g["note"] = "сопоставлена со строкой отчёта спот-типа"
                items["derivatives"] += got
            if sc["absent"] and "cash" in policy.report_components:
                # DEC18 (TDM#588): a book the report on B lacks has base 0; its cash balances (the futures' result in
                # the currency, the cash of FX deals that move the OCP) come from the cash report, by currency, as of
                # B, so that the trades after B are added once: those of B's own cash (``BaseDay.cash``), else, on the
                # run of B itself, the run's
                at_b = day is not None and day.cash is not None
                for b in sorted(won):
                    src = [x for x in day.cash if x.book_id == b and x.ccy == ccy] if at_b else \
                        [x for x in by_bc.get((b, ccy), ()) if x.component == "cash" and x.basis == "balance"]
                    got = [{"kind": "balance", "book_id": b, "key": x.key, "amount": x.amount,
                            **({"note": x.note} if x.note else {})} for x in src if x.amount]
                    items["balances"] += got
                    when = (day.cash_dates if at_b else cash_dates or {}).get(b)
                    if got and b0 is not None and b0 < on and not at_b:
                        issues["balances_not_at_base"].append(f"{where} {ccy}: остатки на дату прогона")
                    elif got and b0 is not None and when is not None and when < b0:
                        issues["balances_older_than_base"].append(
                            f"{where} {ccy}: остатки от {when:%d.%m.%Y}, база {b0:%d.%m.%Y}")
            if day is not None and "bonds" in policy.report_components:
                items["bonds"] += [{"kind": "position", "position_id": m.position_id, "book_id": m.book_id,
                                    "mv_base": m.mv_base, "mv_now": m.mv_now, "paid": m.paid, "amount": m.amount,
                                    **({"note": m.note} if m.note else {})}
                                   for m in day.bonds if m.book_id in won and m.ccy == ccy and m.amount]
            if day is not None:
                items["trades"] += [{"kind": "trade", "trade_id": t.trade_id, "book_id": t.book_id, "leg": t.leg,
                                     "trade_date": t.trade_date, "amount": t.amount,
                                     **({"position_id": t.position_id} if t.position_id else {}),
                                     **({"asset": t.asset} if t.asset else {}),
                                     **({"value_date": t.value_date} if t.value_date else {}),
                                     **({"note": t.note} if t.note else {})}
                                    for t in day.trades or () if t.book_id in won and t.ccy == ccy and t.amount
                                    and (t.book_id, t.position_id) not in (excluded_futures or ())
                                    and not (t.pv_kind and t.position_id in in_pv)]  # its position's whole PV is counted
            added: dict[str, float] = defaultdict(float)
            for b in sorted(won):
                for x in by_bc.get((b, ccy), ()):
                    if x.component not in policy.report_components and x.amount and (x.position_id, ccy) not in own_keys:
                        items["outside"].append({"kind": "position" if x.position_id else "line",
                                                 "position_id": x.position_id or x.key, "book_id": b,
                                                 "component": x.component, "amount": x.amount})
                        added[x.component] += x.amount
            # ``balances`` only for a book absent from the report that has them (the other lines keep their five terms)
            parts = {p: math.fsum(i["amount"] for i in items[p]) for p in PARTS if p != "balances" or items[p]}
            total = math.fsum(parts.values())
            # DEC18 (TDM#588): one derivative that is nearly the whole gross of a large line is marked
            gross = math.fsum(abs(i["amount"]) for p in PARTS for i in items[p])
            usd = gross * rates[ccy] / rates["USD"] if rates and rates.get(ccy) and rates.get("USD") else None
            deriv_ids = {d.position_id for d in mine}
            big = [{"position_id": i.get("position_id"), "derivative": i.get("derivative") or i.get("component"),
                    "amount": i["amount"], "share": round(abs(i["amount"]) / gross, 4)}
                   for i in items["derivatives"] + [x for x in items["outside"]  # a derivative's whole PV outside
                                                    if x.get("position_id") in deriv_ids]
                   if i.get("kind") in ("position", "report_nominal") and usd is not None
                   and usd >= DERIVATIVE_GROSS_MIN_USD and abs(i["amount"]) >= DERIVATIVE_SHARE_MAX * gross] \
                if gross else []
            for x in big:
                issues["derivative_share"].append(f"{where} {ccy}: {x['position_id'] or KIND_TEXT.get(x['derivative'])}"
                                                  f" — {x['share']:.0%} всех слагаемых строки")
            # TDM#603: per kind the report gives apart, its nominal taken out of the base against what the positions
            # add for it (the PV term, a derivative outside the report whole): a report row type mapped to a
            # derivative kind the positions lack (a spot leg) shows here as a nominal with nothing, or less, added
            kind_of = {x.position_id: x.kind for x in mine}
            excluded = [] if sc["absent"] else [
                {"kind": k, "component": KIND_COMPONENT[k], "nominal": nominal.get(k, 0.0),
                 "added": math.fsum(i["amount"] for i in items["derivatives"] if i.get("derivative") == k),
                 "outside": math.fsum(i["amount"] for i in items["outside"] if kind_of.get(i.get("position_id")) == k),
                 "positions": len({i["position_id"] for i in items["derivatives"] + items["outside"]
                                   if i.get("kind") == "position" and kind_of.get(i.get("position_id")) == k}),
                 "fallback": k in fallback}
                for k in DERIVATIVE_KINDS if k in kinds]
            excluded = [x for x in excluded if x["nominal"] or x["added"] or x["outside"]]
            for x in excluded:
                x["diff"] = x["nominal"] - x["added"] - x["outside"]
            sf_out = [{"value_date": _iso(m.line.value_date), "pair": m.line.pair, "src": m.line.src,
                       "amount": m.line.amount, "book_id": m.line.book_id, "position_id": m.deal.position_id,
                       "trade_ids": list(m.deal.trade_ids), "days": m.days, "others": list(m.others)}
                      for m in sm.matched if m.line.ccy == ccy]
            sf_un = [{"value_date": _iso(u.line.value_date), "pair": u.line.pair, "src": u.line.src,
                      "amount": u.line.amount, "book_id": u.line.book_id, "why": u.why,
                      **({"near": {"position_id": u.near[0], "nominal": u.near[1], "source": u.near[2]}} if u.near else {}),
                      **({"other": {"position_id": u.other[0], "ccy": u.other[1], "nominal": u.other[2],
                                    "source": u.other[3]}} if u.other else {})}
                     for u in sm.unmatched if u.line.ccy == ccy]
            # TDM#807: the book has deals of the kinds a line can be matched with, traded on or before the report's date
            # (or with no date), and the report has no such line for the book: said. ``field``: the file has the field
            # in some row (the adapter gives such lines: this book has none) or in no row (none in the report, or the
            # file was read before the adapter gave them: re-reading may help)
            sf_none = None
            if not spot_in and not sc["absent"]:
                mine_ccy = [d for d in allowed if ccy in d.legs]
                before = sum(1 for d in mine_ccy if b0 is not None and d.trade_date is not None
                             and d.trade_date <= b0)
                after = sum(1 for d in mine_ccy if b0 is not None and d.trade_date is not None and d.trade_date > b0)
                unknown = len(mine_ccy) - before - after
                if before or unknown:  # only deals the report can hold are worth a word
                    sf_none = {"deals": len(mine_ccy), "before": before, "after": after, "unknown": unknown,
                               "field": any(c_.get("spot_field") for c_ in sc["by_ccy"].values())}
            for o in sf_out:
                if o["others"]:
                    issues["spot_future_ambiguous"].append(
                        f"{where} {ccy}: строка на {_iso(o['value_date'])} ближе всего к {o['position_id']}, "
                        f"подходят ещё {', '.join(o['others'][:3])}")
            if sf_un:
                issues["spot_future_unmatched"].append(f"{where} {ccy}: {len(sf_un)} стр.")
            for o in at_df1:
                issues["spot_future_df1"].append(f"{where} {ccy}: {o['position_id']} — {o['note']}")
            has_report = bool(c) or bool(items["base"])
            included = {i["position_id"]: n for i in items["derivatives"] + items["outside"]
                        if (n := futures.get((i.get("book_id"), ccy), {}).get(i.get("position_id"))) is not None}
            contributions = {p: _bounded(v) for p, v in items.items() if v}
            if trades := contributions.get("trades"):
                # The full trade items carry position_id. Keep the existing published trade shape.
                trades["items"] = [{k: v for k, v in item.items() if k != "position_id"} for item in trades["items"]]
            line(sc, won, ccy, total, REPORT, items=items,
                 components=[k for k in COMPONENTS if added.get(k)], outside={k: v for k, v in added.items() if v},
                 reported=parts["base"] if has_report else 0.0 if sc["absent"] else None,
                 base_date=_iso(sc["valid_date"]),
                 set_id=sc["set_id"], base_kind=BASE_ABSENT if sc["absent"] else BASE_SPLIT if split else BASE_WHOLE,
                 parts=parts, contributions=contributions, fallback=fallback,
                 **({"fx_future_nominals": included} if included else {}),
                 split_kinds=sorted(sc["kinds"]) if not sc["absent"] else [], partial_pv=partial, no_pv=no_pv,
                 base_older=b0 is not None and business_days_between(b0, on, is_business_day) > 1,
                 excluded=excluded, derivative_types=[] if sc["absent"] else _types_out(types),
                 **({"spot_future": {"out": sf_out, "unmatched": sf_un, "df1": at_df1,
                                     **({"none": sf_none} if sf_none else {})}}
                    if sf_out or sf_un or at_df1 or sf_none else {}),
                 **({"derivative_share": sorted(big, key=lambda x: -abs(x["amount"]))[:CONTRIBUTIONS_MAX]}
                    if big else {}))
    covered = {b for sc in scopes.values() for b in sc["books"]}
    for x in outside_report:
        book, ccy = x["book_id"], x["ccy"]
        included = futures.get((book, ccy), {})
        if book not in covered and ccy != policy.reporting_ccy and (x["derived"] or included):
            line({"entity": x["entity"], "book_id": book, "valid_date": None}, [book], ccy, x["derived"], DERIVED,
                 **({"fx_future_nominals": included} if included else {}))
    absent = sorted(b for (s, b), sc in scopes.items() if sc["absent"] and any(
        x["book_id"] == b for x in out))
    if absent:
        notes.append("книги юрлица без строк в отчёте ОВП (база 0, к ней — PV деривативов и изменения дня): "
                     + ", ".join(absent))
    return out, notes, _day_gaps(issues, policy), covered


DAY_GAP_TEXT = {
    "carried_forward_unit": "строки отчёта ОВП, перенесённые с даты раньше базы (книги нет в отчёте на дату базы): "
                            "отчёт — полный срез юрлица, их база 0",
    "report_without_derivatives_split": "отчёт ОВП без разбивки деривативов (ни в одной строке файла нет поля "
                                        "derivatives_ccy: файл прочитан адаптером до private/1.7 или до того, как в "
                                        "адаптере заданы виды строк деривативов, и после этого не перечитан): база "
                                        "держит будущие потоки деривативов по номиналу, их PV не добавлен. Чтобы дата "
                                        "перешла на текущую методику, перечитайте отчёты с даты отчёта («Настройки» → "
                                        "«Адаптер и источники» → «Папки» → карточка «Перечитать отчёты за период» → "
                                        "кнопка «Перечитать»; карточка видна только с этого компьютера или "
                                        "администратору)",
    "derivatives_partial_pv": "позиции вида без PV (нет условий сделки или ядро не оценило): если PV нет ни у одной, "
                              "взят номинал вида из отчёта ОВП; если только у части — номинал отчёта по позициям не "
                              "делится, у позиций без PV взят их номинал из отчёта позиций — проверьте сверку номинала",
    "derivatives_unknown_last_flow": "у дериватива нет даты последнего потока: считается, что поток после базы есть",
    "derivatives_nominal_fallback": "PV дериватива нет (нет условий сделки или ядро не оценило): взят номинал "
                                    "из отчёта ОВП",
    "expired_future_report_nominal": "в совокупном номинале отчёта могут быть истёкшие фьючерсы. "
                                     "В ОВП включены только доступные действующие позиции фьючерсов",
    "base_older": "база — отчёт ОВП не за прошлый рабочий день: переоценка и сделки — с даты отчёта",
    "trades_not_loaded": "сделки после базы загружены не за все рабочие дни",
    "no_base_run": "прогона за дату базы нет: переоценка облигаций с даты базы не посчитана",
    "trades_not_valued": "сделки после базы, которые правило ОВП не оценивает (не облигация и не валюта)",
    "trades_unknown_book": "сделки после базы в книгах, которых нет в справочнике книг: в ОВП не вошли",
    "derivative_share": "один дериватив — почти вся сумма слагаемых строки ОВП (DEC18): проверьте его номинал и вид",
    "spot_future_unmatched": "строки отчёта ОВП спот-типа с будущей датой не сопоставлены ни с одной сделкой книги: "
                             "остаются в базе по номиналу",
    "spot_future_partial": "сделка, чья строка отчёта вынесена из базы, найдена в отчёте не по всем ногам: остальные ноги "
                           "считаются по прежнему правилу",
    "spot_future_ambiguous": "строке отчёта ОВП спот-типа подошло несколько сделок: взята ближайшая по дате",
    "spot_future_df1": "сделка, чья строка отчёта вынесена из базы, не оценена: номиналы ног с дисконт-фактором 1",
    "balances_older_than_base": "книги нет в отчёте ОВП: последние её остатки по счетам старше даты базы — сделки "
                                "между ними и базой в ОВП не вошли",
    "balances_not_at_base": "книги нет в отчёте ОВП: остатков по счетам на дату базы прогон не прочитал, взяты остатки "
                            "на дату прогона — оплаченные после базы сделки могут быть посчитаны дважды",
}


def _day_gaps(issues: Mapping[str, list[str]], policy: OcpPolicy) -> list[dict[str, Any]]:
    out = []
    for code, text in DAY_GAP_TEXT.items():
        items = list(dict.fromkeys(issues.get(code) or ()))
        if items:
            out.append({"code": code, "items": items[:GAP_LIST],
                        "text": f"{text}: {len(items)} (" + "; ".join(items[:5]) + (", …" if len(items) > 5 else "")
                                + ")"})
    return out


def derivatives_pv(derivs: Iterable[DerivLine], after: date) -> dict[tuple[str, str, str], float]:
    """(book, currency, kind) -> the PV of the derivatives with a value date after ``after`` (or unknown): what a later
    run reads as the PV on this run's date (``derivatives_check``)."""
    out: dict[tuple[str, str, str], float] = defaultdict(float)
    for d in derivs:
        if d.ccy and d.in_term and (d.last_flow is None or d.last_flow > after):
            out[(d.book_id, d.ccy, d.kind)] += d.amount
    return dict(out)


def derivatives_check(comparisons: Sequence[Mapping[str, Any]], derivs: Sequence[DerivLine], on: date,
                      policy: OcpPolicy = PROVISIONAL_POLICY, *, days: Mapping[date, BaseDay] | None = None,
                      is_business_day: Callable[[date], bool] | None = None,
                      units: Sequence[Mapping[str, Any]] = ()) -> list[dict[str, Any]]:
    """Per report scope, currency and derivative kind the report gives apart (private/1.7 ``derivatives_ccy``): the
    report's nominal against the derivatives' PV on the report's date B (always the PV: this run's ``derivative_lines``
    when B is the run's date, else ``derivatives_pv`` of B's run, ``BaseDay.pv_base``; ``pv`` None: unknown), ``diff``
    = nominal − pv, ``over`` beyond ``tolerance_ccy``. A large one hints at incomplete trade terms or a row type mapped
    to a wrong kind. Seen only: it never changes the published figure. A stale unit and one carried forward from before
    its entity's base date (``carried_units``) have none."""
    skip = {u.get("set_id") for u in carried_units(units, {}, on, policy, is_business_day)[1]}
    out = []
    for c in comparisons:
        kinds = c.get("split_kinds") or ()
        if not kinds or c.get("set_id") in skip or _stale(c.get("valid_date"), on, policy, is_business_day):
            continue
        b0 = _day(c.get("valid_date"))
        if b0 is None or b0 >= on:
            at, src = derivatives_pv(derivs, b0 or on), "run"
        else:
            d = (days or {}).get(b0)
            at, src = (d.pv_base, "base_run") if d is not None and d.pv_base is not None else (None, None)
        books_in = c.get("books") or ([c["book_id"]] if c.get("book_id") else [])
        nominal = c.get("reported_derivatives") or {}
        for k in DERIVATIVE_KINDS:
            if k not in kinds:
                continue
            pv = math.fsum(at.get((b, c["ccy"], k), 0.0) for b in books_in) if at is not None else None
            n = nominal.get(k, 0.0)
            if not n and not pv:
                continue
            diff = n - pv if pv is not None else None
            # coverage now (the run's positions): how many of the kind have no PV (valued at a notional or not at all)
            held = {d.position_id for d in derivs if d.kind == k and d.in_term and d.book_id in books_in
                    and d.ccy in (c["ccy"], "")}
            bare = {d.position_id for d in derivs if d.kind == k and d.in_term and d.book_id in books_in
                    and d.ccy in (c["ccy"], "") and not d.has_ocp_value}
            out.append({"entity": c["entity"], "book_id": c.get("book_id"), "books": list(books_in), "ccy": c["ccy"],
                        "kind": k, "component": KIND_COMPONENT[k], "nominal": n, "pv": pv,
                        "pv_date": b0.isoformat() if b0 else None, "pv_source": src, "diff": diff,
                        "set_id": c.get("set_id"), "over": diff is not None and abs(diff) > policy.tolerance_ccy,
                        "positions": len(held), "without_pv": len(bare), "partial": bool(bare) and len(bare) < len(held),
                        "no_pv": bool(held) and bare >= held,
                        **({"note": "PV на базу неизвестен"} if pv is None else {})})
    return out


def transfers(lines: Sequence[OcpLine], books: Mapping[str, Mapping[str, Any]],
              terms: Mapping[str, Sequence[Mapping[str, Any]]], policy: OcpPolicy = PROVISIONAL_POLICY
              ) -> list[dict[str, Any]]:
    """Per book with an ``ocp_to`` or a transfer deal, per currency: before, transferred, after, expected, gap and
    the deals (see the module docstring)."""
    by: dict[tuple[str, str], dict[str, Any]] = {}
    deal_books = {x.book_id for x in lines if x.component == "transfers"}
    for x in lines:
        if not ((books.get(x.book_id) or {}).get("ocp_to") or x.book_id in deal_books):
            continue
        r = by.setdefault((x.book_id, x.ccy), {"before": 0.0, "transferred": 0.0, "deals": []})
        if x.component == "transfers":
            r["transferred"] += x.amount
            t = list(terms.get(x.position_id or "", ()))
            r["deals"].append({
                "position_id": x.position_id, "amount": x.amount,
                "trade_ids": sorted({str(v["trade_id"]) for v in t if v.get("trade_id")}),
                "counterparty": next((str(v["counterparty_id"]) for v in t if v.get("counterparty_id")), None),
                "rate": next((f for v in t if (f := _f(v.get("contract_rate"))) is not None), None),
                "value_date": next((str(v["value_date"]) for v in t if v.get("value_date")), None)})
        else:
            r["before"] += x.amount
    out = []
    for (b, ccy), r in sorted(by.items()):
        m = books.get(b) or {}
        after = r["before"] + r["transferred"]
        expected = -r["before"] if policy.transfer_target is TransferTarget.FULL else None
        cps = {d["counterparty"] for d in r["deals"] if d["counterparty"]}
        out.append({"book_id": b, "entity": m.get("entity"), "ocp_to": m.get("ocp_to") or (
            next(iter(cps)) if len(cps) == 1 else None), "ccy": ccy, "before": r["before"],
            "transferred": r["transferred"], "after": after, "expected": expected,
            "gap": after if expected is not None else None, "source": bool(m.get("ocp_to")),
            "over": expected is not None and abs(after) > policy.tolerance_ccy and bool(m.get("ocp_to")),
            "rate": next((d["rate"] for d in r["deals"] if d["rate"] is not None), None),
            "value_date": next((d["value_date"] for d in r["deals"] if d["value_date"]), None),
            "deals": r["deals"]})
    return out


def by_currency(lines: Iterable[OcpLine]) -> dict[str, dict[str, float]]:
    """currency -> component -> amount, over every book (the desk's OCP)."""
    out: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for x in lines:
        out[x.ccy][x.component] += x.amount
    return {c: dict(v) for c, v in sorted(out.items())}


def provisional(policy: OcpPolicy, given: Iterable[str] = ()) -> list[str]:
    """The ``OPEN_DECISIONS`` fields not given by a decision (``given``): all of them until TDM#60."""
    g = set(given)
    return [d.field for d in OPEN_DECISIONS if d.field not in g]


@dataclass
class OcpResult:
    lines: list[OcpLine] = field(default_factory=list)
    per_position: dict[str, dict[str, Any]] = field(default_factory=dict)
    comparisons: list[dict[str, Any]] = field(default_factory=list)
    outside_report: list[dict[str, Any]] = field(default_factory=list)
    transfers: list[dict[str, Any]] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)
    published: list[dict[str, Any]] = field(default_factory=list)
    gaps: list[dict[str, Any]] = field(default_factory=list)
    derivatives_check: list[dict[str, Any]] = field(default_factory=list)
    """``report_base_plus_day``: the report's derivative nominal against their PV on its date (``derivatives_check``)."""
    derivatives_pv: list[dict[str, Any]] = field(default_factory=list)
    """``report_base_plus_day``: the derivatives' PV of this run per book, currency and kind with a value date after
    its date (``derivatives_pv``): the PV on B of a later run whose base is this date."""
    items: OcpItemsByLine = field(default_factory=dict)
    """Full contributions by published line index and part, in calculation order."""


def compute_ocp(rows: Sequence[Mapping[str, Any]], books: Mapping[str, Mapping[str, Any]], on: date, *,
                terms: Iterable[Mapping[str, Any]] = (), cash: Iterable[Mapping[str, Any]] = (),
                liabilities: Iterable[FundingLiability] = (), report_rows: Sequence[Mapping[str, Any]] = (),
                report_units: Sequence[Mapping[str, Any]] = (), policy: OcpPolicy = PROVISIONAL_POLICY,
                days: Mapping[date, BaseDay] | None = None,
                is_business_day: Callable[[date], bool] | None = None,
                valid_dates: Mapping[str, Any] | None = None, rates: Mapping[str, float] | None = None
                ) -> OcpResult:
    """The whole OCP of a run: lines, per position, the reconciliation with the report, the transfers, the published
    OCP and its gaps. ``days``: per base date before ``on`` what changed since it (``report_base_plus_day``,
    ``BaseDay``); ``is_business_day``: the run's calendar for the age of a base (weekdays without it); ``valid_dates``:
    book -> the valid date of its positions set in the run (a trade on or before it is in the positions)."""
    tb = terms_by_position(rows, terms)
    lines, per_pos, notes = position_lines(rows, books, tb, on, policy)
    cash = list(cash)
    cl, cash_notes = cash_lines(cash, policy)
    net = {r["position_id"] for r in rows if _net_of_liability(r)}
    liabilities = list(liabilities)
    if policy.bond_funding_liability and (twice := sorted(x.position_id for x in liabilities if x.position_id in net)):
        notes.append("пассив фондирования уже вычтен из FX-дельты облигаций, второй раз не вычитается: "
                     + ", ".join(twice))
    lines += cl + liability_lines([x for x in liabilities if x.position_id not in net], policy)
    comps, outside = reconcile(lines, report_rows, report_units, books, policy)
    derivs: list[DerivLine] = []
    check: list[dict[str, Any]] = []
    items: OcpItemsByLine = {}
    if policy.published is PublishedBasis.REPORT_BASE_PLUS_DAY:
        derivs = derivative_lines(rows, books, tb, on, policy)
        expired_futures: dict[tuple[str, str], list[tuple[date, float | None]]] = defaultdict(list)
        unconfirmed_futures: set[tuple[str, str]] = set()
        excluded_futures: set[tuple[str, str]] = set()
        for r in rows:
            ex = r.get("extra") or {}
            book, pid = r["book_id"], r["position_id"]
            unconfirmed = ex.get("ocp_unconfirmed") or {}
            if unconfirmed.get("kind") == FX_FUTURE_GROUP:
                excluded_futures.add((book, pid))
                reason = unconfirmed.get("reason")
                if reason != "no_future_quote":
                    currencies = {c for key in ("ccy", "quote_ccy") if (c := unconfirmed.get(key))}
                    if reason == "no_future_pair" or not currencies:
                        currencies = {""}  # the missing leg can affect any foreign currency of the book
                    unconfirmed_futures.update((book, c) for c in currencies)
            if ex.get("fx_future_state") == "expired" and (expiry := _day(r.get("maturity"))) is not None:
                excluded_futures.add((book, pid))
                rep = ex.get("reported") or {}
                ccy = _code(rep.get("ccy"))
                quote = _code((rep.get("x") or {}).get("x_sec_cur") or rep.get("x_sec_cur"))
                if ccy:
                    expired_futures[book, ccy].append((expiry, _f(rep.get("amount_ccy"))))
                if quote and quote not in (ccy, policy.reporting_ccy):
                    # The base report's quote leg may use a different cross rate. Its amount is unknown here.
                    expired_futures[book, quote].append((expiry, None))
        if days:  # the trades after each base, now that the run's positions and derivatives are known
            kind_of = {d.position_id: d.kind for d in derivs}
            held = held_trades(rows)
            comp_of = {pid: x["component"] for pid, x in per_pos.items()}
            days = {b: d if d.trades is not None or d.trade_rows is None else
                    _with_trades(d, trade_flows(d.trade_rows, books, valid_dates or {}, kind_of, policy, after=b,
                                                held=held, components=comp_of))
                    for b, d in days.items()}
            days = {b: d if d.cash_rows is None or d.cash is not None else
                    replace(d, cash=cash_lines(d.cash_rows, policy)[0], cash_dates=cash_dates(d.cash_rows))
                    for b, d in days.items()}
        pub, pub_notes, day_gaps, covered = published_day(comps, outside, lines, on, policy, books=books,
                                                           units=report_units, days=days,
                                                           is_business_day=is_business_day, derivs=derivs,
                                                           rates=rates, cash_dates=cash_dates(cash),
                                                           expired_futures=expired_futures,
                                                           unconfirmed_futures=unconfirmed_futures,
                                                           excluded_futures=excluded_futures,
                                                           spot=spot_deals(rows, books, tb, on, policy),
                                                           items_by_line=items)
        old = {u.get("set_id") for u in carried_units(report_units, {str(b): str(m.get("entity") or "—")
                                                                     for b, m in books.items()}, on, policy,
                                                       is_business_day)[1]}
        gap = gaps(lines, [u for u in report_units if u.get("set_id") not in old],
                   [x for x in outside if x["book_id"] not in covered], on, policy,
                   [c for c in comps if c.get("set_id") not in old], is_business_day) + day_gaps + unconfirmed_gap(rows)
        check = derivatives_check(comps, derivs, on, policy, days=days, is_business_day=is_business_day,
                                  units=report_units)
    else:
        pub, pub_notes = published(comps, outside, lines, on, policy)
        gap = gaps(lines, report_units, outside, on, policy, comps) + unconfirmed_gap(rows)
    return OcpResult(lines, per_pos, comps, outside, transfers(lines, books, tb, policy),
                     notes + cash_notes + pub_notes, pub, gap, check,
                     [{"book_id": b, "ccy": c, "kind": k, "amount": v}
                      for (b, c, k), v in sorted(derivatives_pv(derivs, on).items())], items=items)


def cash_dates(rows: Iterable[Mapping[str, Any]]) -> dict[str, date]:
    """Book -> the newest ``_valid_date`` of its ``cash_balances`` rows (``store.dataset_rows``); a row without one
    says nothing."""
    out: dict[str, date] = {}
    for r in rows:
        d = _day(r.get("_valid_date"))
        if d is not None and r.get("book_id") is not None:
            b = str(r["book_id"])
            out[b] = max(out.get(b, d), d)
    return out


def held_trades(rows: Iterable[Mapping[str, Any]]) -> dict[tuple[str, str], str]:
    """(book, trade_id) -> position_id of the trades the run holds in rows of its own, not by the date of the book's
    positions (``trade_flows``: a trade the run holds is in the positions, as that row, and not counted a second time):
    the derivatives off the positions report included by the switch (``extra.off_report``, TDM#468: the trade of the
    ``trades`` dataset and the row are one deal) and the rows an INTRADAY run folded its trades into
    (``extra.reported.x.intraday_trades``, ``desk.trades``, TDM#557: the trade is in the row's quantity and MV, a bond
    in the bonds' revaluation, TDM#721). Only a trade the run took in is listed there: one it left out is no one's."""
    out = {}
    for r in rows:
        ex = r.get("extra") or {}
        book, pid = str(r["book_id"]), str(r["position_id"])
        if ex.get("off_report"):
            tid = (ex.get("reported") or {}).get("deal_id") or pid.partition("|")[2]
            if tid:
                out[(book, str(tid))] = pid
        x = (ex.get("reported") or {}).get("x")
        marked = x.get("intraday_trades") if isinstance(x, Mapping) else None
        for tid in marked if isinstance(marked, list | tuple) else ():
            out[(book, str(tid))] = pid
    return out


def _with_trades(d: BaseDay, legs: TradeLegs) -> BaseDay:
    return replace(d, trades=legs.flows, trades_not_valued=legs.not_valued, trades_unknown_book=legs.unknown_book,
                   new_positions={f.position_id for f in legs.flows if f.pv_kind and f.position_id})
