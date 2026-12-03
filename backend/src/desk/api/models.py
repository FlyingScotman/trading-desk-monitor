"""Response models of desk API v1: the OpenAPI the S6 frontend generates TypeScript from."""

from __future__ import annotations

from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

RunType = Literal["EOD", "INTRADAY", "TEST", "REPLAY"]
RunStatus = Literal["loading", "complete", "failed"]
COMPAT = "compat, removed with window.DESK (M7)"


class ErrorOut(BaseModel):
    code: Literal["not_found", "invalid_parameter", "store_unavailable", "internal", "unauthorized", "forbidden",
                  "locked"]
    message: str
    request_id: str
    details: Any = None


class RunHeader(BaseModel):
    run_id: int
    run_type: RunType
    business_date: date
    prev_date: date | None
    cut_type: str = Field(description="eod_preliminary / eod_final / intraday")
    status: RunStatus
    started_at: datetime
    completed_at: datetime | None
    supersedes_run_id: int | None
    is_default: bool = Field(description="The default run of its date: the latest complete EOD run on "
                                         "eod_final, otherwise on eod_preliminary (04 §3)")
    is_current: bool = Field(False, description="The run shown for its date (R11): its default run, otherwise its "
                                                "latest complete INTRADAY run (today's book on the latest intraday "
                                                "cut). Only the latest INTRADAY run of a date is kept; a run it "
                                                "replaced stays one hour more, for a page opened on it (TDM#675)")
    cut_ts: datetime | None = Field(None, description="Nominal UTC instant of the market cut (the intraday cut "
                                                      "time); null for runs made before R11")
    label: str = Field("", description="The run's market slice as the pages show it: «20.10 14:30 МСК · внутри "
                                       "дня», «19.10 · закрытие предв.», «19.10 · закрытие»")
    prev_cut_type: str | None = Field(None, description="Cut of the snapshot the flash PnL is measured against "
                                                        "(eod_final, else eod_preliminary); null without one")
    pnl_basis: str | None = Field(None, description="Set when the flash PnL is not against the previous business "
                                                    "day's eod_final: what it is against («PnL от 15.10 (закрытие): "
                                                    "нет закрытия 16.10»)")
    second_order: bool = Field(True, description="false: the run was valued without the second derivatives (the first "
                               "pass of the history, TDM#627): its positions' gamma is empty and the bonds' convexity "
                               "null because they are not computed yet, not because they are zero; the second pass makes "
                               "the date's run again with them. True: it has them (and every run made before this flag)")
    market_snapshot_id: str
    static_snapshot_id: str
    coverage: dict[str, Any] | None = Field(description="{book: {quality: n}, _total: {...}}")
    totals: dict[str, Any] | None = Field(description="{book: {pv_rub, dv01_rub, cs01_rub, pnl}, _total}")
    as_of: date = Field(description=f"= business_date; {COMPAT}")
    published_at: datetime | None = Field(description=f"= completed_at; {COMPAT}")


class RunList(BaseModel):
    runs: list[RunHeader]
    next_cursor: int | None = Field(description="Pass as cursor for the next page; null on the last page")


class LogLine(BaseModel):
    seq: int
    level: Literal["INFO", "WARN", "ERROR"]
    message: str


class RunDetail(RunHeader):
    error: str | None
    lineage: dict[str, Any] = Field(description="EodContext.lineage() plus the run's lineage columns (04 §3)")
    log: list[LogLine]


class Position(BaseModel):
    position_id: str
    book_id: str
    secid: str | None = Field(description="null: no instrument (an FX, OTC or unmapped row; fact says what)")
    quantity: float | None = Field(description="Number of bonds; null for an FX row or a bond given by face only")
    quality: str | None = Field(description="null: not valued (no data at all); reason says why")
    reason: str | None
    pv_rub: float | None
    dv01_rub: float | None
    cs01_rub: float | None
    fact: dict[str, Any] | None = Field(description="The published position record (tdm position row format)")
    pnl: dict[str, Any] | None = Field(description="Flash PnL components plus extra; null without PnL")
    no_pnl: dict[str, Any] | None = Field(description="{reason, detail} when priced but without PnL")
    alias: str | None = Field(None, description="The display name a user gave fact.isin (PUT /api/v1/instruments/"
                                                "alias), in force now, old runs too; null: none, show fact.name")
    short_name: str | None = Field(None, description="The short name a user gave fact.isin (PUT /api/v1/instruments/"
                                                     "short-name), in force now, old runs too; null: none, show "
                                                     "fact.extra.short_name (the exchange's)")


class PositionList(BaseModel):
    run_id: int
    positions: list[Position]


ProvenanceState = Literal["present", "absent", "unknown", "not_needed"]
MarketState = Literal["ok", "replaced", "stale", "missing", "pending", "unknown"]


class ProvenanceItem(BaseModel):
    """One set (a file of a dataset) a source has on the deal, with what links it: the report row, a terms leg, a
    trade, a currency of the book."""
    model_config = ConfigDict(extra="allow")
    dataset: str
    dataset_name: str = Field(description="The monitor's name of the dataset (daystatus.DATASET_NAMES)")
    source: str | None = Field(description="The adapter's source id")
    file_name: str | None
    report_date: date | None
    valid_date: date | None
    loaded_at: datetime | None = Field(description="When the monitor stored the set")


class ProvenanceSource(BaseModel):
    key: Literal["positions", "trade_terms", "trades", "ocp", "cash_balances"]
    name: str
    level: Literal["deal", "book_ccy", "entity_ccy"] = Field(
        description="deal: matched by the deal; book_ccy: by book and currency only (no key of a deal); entity_ccy: "
                    "by the book's legal entity and currency (an OCP report without books)")
    level_text: str
    state: ProvenanceState = Field(description="unknown: the run did not record it (an older run)")
    state_text: str
    text: str
    items: list[ProvenanceItem]


class ProvenanceMismatch(BaseModel):
    code: Literal["report_no_terms", "trades_no_report", "terms_no_report", "deal_on_rows", "report_trades_gap"]
    text: str = Field(description="The mismatch in words, with its explanation (``detail_text``) after a colon")
    detail: Literal["no_terms", "superseded", "other_book", "set_not_read", "not_linked"] | None = Field(
        default=None, description="report_no_terms only (TDM#753): why there are no terms. no_terms: none for this trade "
                                  "in the store; superseded: only in an older set the current one dropped; other_book: "
                                  "only in another book; set_not_read: in this book, in a set the run did not read "
                                  "(recompute the date); not_linked: in a set the run read, the link rule did not take them")
    detail_text: str | None = Field(default=None, description="The explanation of ``detail`` in words")


class MarketNeed(BaseModel):
    kind: Literal["curve", "fx", "fixing", "quote"]
    id: str
    name: str
    state: MarketState
    state_text: str
    text: str


class ProvenanceMarket(BaseModel):
    basis: Literal["used", "needed", "none", "unknown"] = Field(
        description="used: what the valuation used; needed: an unvalued deal, what its terms need; none: no market "
                    "data used (not valued, or the report's value); unknown: not recorded")
    text: str
    items: list[MarketNeed]
    notes: list[str]


class PositionProvenance(BaseModel):
    """Where a position's data came from (TDM#617, api.provenance): the card's «Откуда данные»."""
    run_id: int
    business_date: date
    position_id: str
    book_id: str
    kind: Literal["bond", "derivative", "other"]
    valued: bool
    off_report: bool
    sources: list[ProvenanceSource]
    mismatches: list[ProvenanceMismatch]
    market: ProvenanceMarket


class PnlSums(BaseModel):
    """Sums over the positions with a flash PnL; null when none has one."""

    carry: float | None
    rolldown: float | None
    rates: float | None
    spread: float | None
    yield_move: float | None = None
    fx_gross: float | None
    fx_funding: float | None
    funding: float | None
    convexity: float | None
    new_trades: float | None
    other: float | None
    total: float | None
    n_positions: int = Field(description="Valued positions")
    n_pnl: int = Field(description="Of those, with a flash PnL")


class PositionPnl(BaseModel):
    position_id: str
    book_id: str
    components: dict[str, Any] | None = Field(description="Flash PnL components (as_tdm); null without PnL")
    total: float | None
    extra: dict[str, Any] | None = Field(description="Method, flags and checks of the flash PnL")
    no_pnl: dict[str, Any] | None


class RunPnl(BaseModel):
    run_id: int
    positions: list[PositionPnl]
    totals: dict[str, PnlSums] = Field(description="Per book and _total")


FundingState = Literal["computed", "not_configured", "invalid_config", "failed", "not_computed"]


class FundingPeriod(BaseModel):
    start: date = Field(description="The previous business day (excluded)")
    end: date = Field(description="The run's business date (included)")
    days: int = Field(description="Calendar days accrued")


class FundingTotals(BaseModel):
    total: float = Field(description="All funding lines, RUB (a cost is negative)")
    in_positions: float = Field(description="Of it, in the positions' flash PnL (component funding)")
    book_level: float = Field(description="Of it, book-level lines: cash, closed positions, positions without PnL")
    lines: int
    positions_funded: int


class FundingWriteOff(BaseModel):
    periodicity: str | None = Field(description="daily / monthly / quarterly / none; null: not set (a problem)")
    last: date | None = Field(description="The last write-off date on or before the run's date")
    since_write_off: float | None = Field(description="Funding accrued since it, RUB (this and earlier default runs)")


class BookFunding(BaseModel):
    book_id: str
    entity: str | None
    book_type: str | None
    base: str | None = Field(description="What the book type is funded on: mv_clean, mv_dirty, cash, cost, none")
    total: float
    in_positions: float
    book_level: float
    lines: int
    by_kind: dict[str, float] = Field(description="POS, HTM, CASH, ENTITY_CASH, REPO")
    problems: int
    write_off: FundingWriteOff | None


class FundingLineOut(BaseModel):
    key: str
    kind: str
    ref: str
    book_id: str
    book_type: str
    entity: str
    ccy: str
    position_id: str | None
    base: str
    rate_expr: str
    rate_pct: float = Field(description="Rate of the period's last day, %")
    day_basis: str
    body_ccy: float = Field(description="Funded body of the last day, signed (a long bond: negative)")
    body_rub: float
    days: int
    first_day: date
    last_day: date
    interest_ccy: float
    interest_rub: float
    in_position: bool = Field(description="In the position's flash PnL (component funding)")
    note: str
    rule_id: str | None = Field(default=None, description="The rule that gave the rate (of the last day); null: the "
                                                          "line's contract rate")
    rule_source: str = Field(default="adapter", description="adapter, settings, settings_override, default (the market "
                                                            "default rate of the settings), contract")
    default_rate: bool = Field(default=False, description="Funded at the market default rate («рыночная ставка по "
                                                          "умолчанию»), not at a transfer rate")


class FundingProblemOut(BaseModel):
    kind: str
    ref: str
    reason: str
    book_id: str | None


class FxLiabilityPosition(BaseModel):
    """A foreign-currency bond's currency OCP liability (``publish.fx_liability``, OQ-04, OQ-17, TDM#54, TDM#266)."""

    state: Literal["computed", "none", "problem", "not_configured", "invalid_config"] = Field(
        description="computed: its FX delta is net of the liability; otherwise the FX delta is the dirty MV and "
                    "``reason`` says why")
    reason: str | None = None
    ccy: str | None = None
    amount_ccy: float | None = Field(None, description="The liability, signed (a long bond: negative)")
    reference: Literal["prev_dirty_mv", "purchase_cost", "current_dirty_mv"] | None = Field(
        None, description="What the liability is: the dirty MV of the previous business day (the last OCP transfer), "
                          "the purchase cost (a position new on the day), today's dirty MV (no previous day: OCP 0)")
    reference_mv_ccy: float | None = Field(None, description="That dirty MV (or cost) in the currency, signed")
    reference_date: str | None = Field(None, description="The previous business day, for prev_dirty_mv")
    reference_text: str | None = None
    clean_mv_ccy: float | None = None
    accrued_ccy: float | None = None
    dirty_mv_ccy: float | None = None
    coupons_ccy: float | None = Field(None, description="Coupons received on the day in the currency, in the OCP")
    base: str | None = Field(None, description="The funding base (the rate's body, DEC01); not the liability's")
    fx_delta_gross: float | None = Field(None, description="FX delta before the liability: the dirty MV")
    fx_delta_net: float | None = Field(None, description="The published FX delta (OCP): dirty MV + liability + "
                                                         "coupons of the day, the FX PnL since the last transfer")
    fx_funding: float | None = Field(None, description="FX revaluation of the liability held over the day (the D-1 "
                                                       "dirty MV) in the PnL, RUB")
    fx_funding_cbr: float | None = None
    note: str | None = None


class FxLiability(BaseModel):
    """The currency OCP liability of the run's foreign-currency bonds; ``provisional``: what the rule takes until the
    data has more (the residual of past days does not accumulate)."""

    status: str
    text: str
    rule: str
    provisional: list[str]
    by_ccy: dict[str, float] = Field(description="Liabilities by currency, signed")
    positions: dict[str, FxLiabilityPosition]
    notes: list[str]


class RunFunding(BaseModel):
    """The run's funding (wave B1, ``publish.funding_run``). ``state`` not_configured: no funding rule (adapter
    or settings) and the market default rate off, nothing is funded and nothing is shown as 0; not_computed: a run
    before B1."""

    run_id: int
    state: FundingState
    text: str
    period: FundingPeriod | None
    reporting_ccy: str
    totals: FundingTotals | None
    books: list[BookFunding]
    entities: dict[str, float] = Field(description="Funding by entity, RUB")
    problems: list[FundingProblemOut]
    notes: list[str]
    provisional: list[str] = Field(description="Policy fields at the engine's provisional default (OPEN_DECISIONS)")
    policy: dict[str, Any] | None = Field(description="The FundingPolicy applied, with the source of each field")
    lines: list[FundingLineOut]
    default_rate: dict[str, Any] | None = Field(default=None, description="The market default rate of the settings in "
                                                "force (by currency), and how many lines and positions it funded")
    fx_liability: FxLiability | None = Field(None, description="The bonds' currency OCP liability (TDM#54, #266); "
                                                               "null for a run before it")


class ParallelRow(BaseModel):
    """One derivative position valued two ways (``publish.derivatives_parallel``)."""

    position_id: str
    book_id: str
    product: str | None = Field(description="Core's product (fx_forward, fx_swap, fx_ndf, fx_cross, fx_future; "
                                "several joined by +), else <asset_class>_other")
    status: Literal["both", "computed_only", "computed_invalid", "imported_only", "neither"]
    used: Literal["computed", "imported", "none"] = Field(description="The value the run publishes, or none for an "
                                                          "unvalued CDS")
    computed_pv_rub: float | None = Field(description="PV by core from the trade terms (result v3)")
    imported_pv_rub: float | None = Field(description="PV the report states (mv_rub, else the trades' pv_rub)")
    diff_rub: float | None = None
    over: bool | None = Field(None, description="diff above the tolerance")
    reason: str | None = Field(None, description="Why core did not value the row (pv_not_finite: core's PV is not a "
                                                 "finite number)")


class RunDerivatives(BaseModel):
    """Derivatives computed by core next to the report's PV, before a product is switched (TDM#49). ``state``
    not_computed: a run before this block; sums are per status, money sums over the rows with both values."""

    run_id: int
    state: Literal["computed", "not_computed"]
    tolerance: dict[str, Any] | None
    totals: dict[str, Any] | None
    by_book: dict[str, dict[str, Any]]
    by_product: dict[str, dict[str, Any]]
    reasons: dict[str, int]
    rows: list[ParallelRow]


OcpState = Literal["computed", "no_report", "failed", "not_computed"]


class OcpLineOut(BaseModel):
    key: str = Field(description="position_id, CASH|<book>|<ccy>|<account>, FUND|<position_id>")
    component: str = Field(description="cash, fx_legs, ndf, futures, options, bonds, funding, other, transfers")
    book_id: str
    entity: str
    ccy: str
    amount: float = Field(description="Signed, units of the currency: + long")
    position_id: str | None
    basis: str = Field(description="spot_equivalent, nominal, notional, amount, balance, liability, mv")
    note: str
    pv: float | None = Field(None, description="basis nominal: the PV (core's FX delta) of the amount")


class OcpOriginSet(BaseModel):
    """The set a derived item was read from (TDM#713): a book's positions set or a cash balances set."""

    set_id: int | None = None
    valid_date: date | None = Field(None, description="The set's valid date")
    carried: bool = Field(description="True: the set is older than the run's date, carried forward")
    age_days: int | None = Field(None, description="Calendar days from the set's valid date to the run's date")
    source: str | None = None
    file_name: str | None = Field(None, description="The file the set was read from, as the store has it")
    report_date: date | None = None


class OcpOriginItem(BaseModel):
    """One OCP line the figure sums: a position, a cash balance of a book and currency or a funding liability."""

    kind: Literal["position", "cash", "liability"]
    key: str
    position_id: str | None = None
    book_id: str
    component: str
    basis: str
    amount: float = Field(description="Signed, units of the currency")
    pv: float | None = None
    note: str = ""
    name: str | None = Field(None, description="position, liability: the run's name of the instrument")
    isin: str | None = Field(None, description="position, liability: the security's ISIN for display alias lookup")
    instr_type: str | None = None
    asset_class: str | None = None
    maturity: str | None = None
    secid: str | None = None
    set: OcpOriginSet | None = Field(None, description="position: the set of the book the run took the position from")
    restored: bool | None = Field(None, description="cash: the reading of the balances gives the stored amount back")
    accounts: list[dict[str, Any]] = Field(default_factory=list, description="cash, restored: its accounts")
    sets: list[OcpOriginSet] = Field(default_factory=list, description="cash, restored: the sets of its accounts")


class OcpOriginBook(BaseModel):
    book_id: str
    set: OcpOriginSet | None = Field(description="The book's positions set the run took (null: the run has none)")


class OcpOrigin(BaseModel):
    """Where a published figure derived from positions comes from (TDM#713, ``api.ocp_origin``): the OCP lines of its
    books in its currency, read for the run at request time; ``sum`` of all items is the figure's ``amount``."""

    entity: str
    book_id: str | None
    books: list[str]
    ccy: str
    source: OcpSource
    amount: float
    sum: float = Field(description="The sum of every item, ``items`` and ``rest``")
    matches: bool = Field(description="``sum`` equals ``amount``")
    items: list[OcpOriginItem] = Field(description="The largest by size")
    rest: dict[str, float] | None = Field(None, description="{count, amount} of the items not listed")
    sets: list[OcpOriginBook] = Field(default_factory=list)


class OcpComparison(BaseModel):
    """The reported OCP against the OCP derived from positions, at the level of the report (a book or an entity)."""

    level: Literal["book", "entity"]
    entity: str
    book_id: str | None
    ccy: str
    reported: float = Field(description="ocp_ccy of the report (0: a covered scope without a row of the currency)")
    reported_rub: float | None
    reported_rate: float | None
    in_report_file: bool = Field(description="The report has a row of this scope and currency")
    src: list[str]
    derived: float = Field(description="All components")
    components: dict[str, float]
    in_report: float = Field(description="The components the report holds (policy report_components)")
    not_in_report: dict[str, float] = Field(description="The components outside the report: the explained part")
    break_: float = Field(alias="break", description="reported - in_report")
    break_rub: float | None = None
    over: bool = Field(description="|break| above the tolerance")
    hints: list[str] = Field(description="Which component (or sign) would close the break")
    set_id: int | None
    valid_date: date | None
    scope: dict[str, str] = Field(default_factory=dict, description="The report unit's scope (entity, book_id)")
    books: list[str] = Field(default_factory=list, description="The books the comparison sums (a run before v2: [])")
    reported_base: float | None = Field(None, description="ocp_ccy as reported: without the derivatives when the "
                                                          "unit gives them apart (private/1.7); before v3: null")
    reported_derivatives: dict[str, float] = Field(default_factory=dict, description=(
        "private/1.7 derivatives_ccy: derivative kind -> the nominal of its future flows the report left out of "
        "ocp_ccy (``reported`` = reported_base + their sum)"))
    split: bool = Field(False, description="The report file gives some derivative kinds apart (private/1.7)")
    split_kinds: list[str] = Field(default_factory=list, description=(
        "The derivative kinds the unit's report file gives apart (private/1.7 derivatives_ccy keys)"))

    model_config = ConfigDict(populate_by_name=True, serialize_by_alias=True)


class OcpDerivativesCheck(BaseModel):
    """The report's nominal of the derivatives' future flows against their PV on the report's date (TDM#531): seen
    only, it never changes the published figure."""

    entity: str
    book_id: str | None
    books: list[str]
    ccy: str
    kind: str = Field(description="The derivative kind (fx_forward, fx_swap, fx_future, ndf, fx_option, swap, other)")
    component: str = Field(description="The OCP component the kind is shown in")
    nominal: float = Field(description="derivatives_ccy of the report (private/1.7)")
    pv: float | None = Field(description="The derivatives' PV on pv_date (their OCP lines); null: unknown")
    pv_date: date | None
    pv_source: Literal["run", "base_run"] | None = Field(description="run: this run (it is of the report's date); "
                                                                     "base_run: the default run of the report's date")
    diff: float | None = Field(description="nominal - pv")
    over: bool = Field(description="|diff| above the tolerance")
    set_id: int | None
    positions: int = Field(0, description="The run's positions of the kind in the scope and currency")
    without_pv: int = Field(0, description="Of them valued at a notional (no terms) or not at all")
    partial: bool = Field(False, description="Some positions of the kind have a PV, some not: the PV is partial")
    no_pv: bool = Field(False, description="No position of the kind has a PV (all at a notional or not valued)")
    note: str | None = Field(None, description="«PV на базу неизвестен»: B's run has no PV of its own (another basis)")


class OcpTransferDeal(BaseModel):
    position_id: str | None
    amount: float
    trade_ids: list[str]
    counterparty: str | None
    rate: float | None
    value_date: date | None


class OcpTransfer(BaseModel):
    book_id: str
    entity: str | None
    ocp_to: str | None = Field(description="The book's ocp_to; a receiving book: the deals' counterparty book")
    source: bool = Field(description="The book transfers its OCP (its ocp_to is set); false: it receives")
    ccy: str
    before: float = Field(description="The book's derived OCP without the transfer deals")
    transferred: float
    after: float
    expected: float | None = Field(description="transfer_target full: -before")
    gap: float | None = Field(description="What the transfer left (after)")
    over: bool
    rate: float | None
    value_date: date | None
    deals: list[OcpTransferDeal]


OcpSource = Literal["report", "derived", "derived_stale_report"]


class OcpPublishedLine(BaseModel):
    """One figure of the published OCP (``rules.ocp.published``, TDM#416): a report scope's report + the components
    outside the report, or a derived OCP."""

    entity: str
    book_id: str | None = Field(description="None: an entity-level report unit (its books in ``books``)")
    books: list[str] = Field(description="The books whose OCP the figure holds")
    ccy: str
    amount: float = Field(description="Signed, units of the currency: + long")
    source: OcpSource = Field(description="report: the report + outside components; derived: from positions (no report "
                                          "unit covers); derived_stale_report: from positions, the unit is too old")
    components: list[str] = Field(description="The components outside the report added to it (source report)")
    outside: dict[str, float] = Field(description="Their amounts")
    reported: float | None = Field(description="The report's figure (an entity's less the books published apart); "
                                               "report_base_plus_day: the base (the parts' base)")
    valid_date: date | None = Field(description="The report unit's date")
    base_date: date | None = Field(None, description="report_base_plus_day: B, the date of the report the figure "
                                                     "starts from")
    set_id: int | None = Field(None, description="report_base_plus_day: the report unit's set (null: a book of a "
                                                 "covered entity without a row)")
    base_kind: Literal["without_derivatives", "with_derivatives", "book_absent"] | None = Field(None, description=(
        "report_base_plus_day: the report without the derivatives' future flows (private/1.7), with them at their "
        "nominal (an adapter before 1.7: their PV not added), a book of a covered entity without a row (base 0)"))
    parts: dict[str, float] | None = Field(None, description=(
        "report_base_plus_day: base, derivatives, bonds, trades, outside -> amount; they sum to ``amount``"))
    contributions: dict[str, dict[str, Any]] | None = Field(None, description=(
        "report_base_plus_day: per part {items: the largest contributions (kind report / report_part / "
        "report_nominal / position / trade with its id and amount), rest: {count, amount} of the others or null}"))
    fallback: list[str] = Field(default_factory=list, description="Derivative kinds taken at the report's nominal: "
                                                                  "no position of the kind in the scope")
    split_kinds: list[str] = Field(default_factory=list, description="The derivative kinds the report gives apart "
                                                                     "for this line (their PV is added)")
    partial_pv: list[str] = Field(default_factory=list, description="Kinds apart whose positions are partly without "
                                                                    "a PV (gap derivatives_partial_pv)")
    no_pv: list[str] = Field(default_factory=list, description="Kinds apart none of whose positions has a PV "
                                                               "(«PV нет ни у одной позиции»)")
    base_older: bool = Field(False, description="The base is older than the previous business day (the run's "
                                                "calendar)")
    excluded: list[dict[str, Any]] = Field(default_factory=list, description=(
        "report_base_plus_day, TDM#603: per derivative kind the report gives apart, {kind, component, nominal: taken "
        "out of the base, added: the PV the positions add for it, outside: a derivative of the kind outside the report, "
        "positions, fallback, diff = nominal − added − outside}"))
    derivative_types: list[dict[str, Any]] = Field(default_factory=list, description=(
        "report_base_plus_day, TDM#603: the report's row types behind ``excluded``, from the adapter's "
        "``x_derivative_types``: {type, kind, kept: false — its future lines taken out as the kind, true — a spot type "
        "left in the base at its nominal, lines, amount}"))
    spot_future: dict[str, Any] | None = Field(None, description=(
        "report_base_plus_day, TDM#693: the report's lines of a spot type with a future value date (the row's "
        "``spot_future``, private/1.9, else the ``x_spot_future`` of an adapter 0.9.14): out — taken out of the base "
        "and replaced by the deal {value_date, pair, amount, position_id, trade_ids, days, others}, unmatched — left "
        "in the base {value_date, pair, amount, why, near?, other?}, df1 — "
        "deals taken at the legs' nominal, discount factor 1 {position_id, trade_ids, amount, note}. TDM#807: "
        "unmatched ``near`` (why amount only) — the leg in the line's currency closest to the line's amount "
        "{position_id, nominal: its signed amount, source: terms (the deal's trade terms), ocp_amount (the position's "
        "nominal) or fx_delta (the position's FX delta: a spot equivalent, not a nominal)}; ``other`` — a deal's leg in "
        "another currency has the line's amount {position_id, ccy, nominal, source}; ``none`` — the book has deals "
        "traded on or before the report's date (or without a date) and the report has no such line for it {deals: the "
        "book's deals with a leg in the currency, before / after: traded on or before / after the report's date, "
        "unknown: no trade date, field: the report file has the spot_future field in some row, so the adapter gives "
        "such lines and the book has none; false: in no row, so there are none or the file was read before the adapter "
        "gave them}"))
    derivative_share: list[dict[str, Any]] = Field(default_factory=list, description=(
        "report_base_plus_day, DEC18 (TDM#588): a derivative that is nearly the whole gross of a large line "
        "{position_id, derivative, amount, share} (gap derivative_share)"))


class OcpPublishedCcy(BaseModel):
    total: float
    rate: float | None
    total_rub: float | None
    by_source: dict[str, float] = Field(description="source -> amount")
    by_part: dict[str, float] | None = Field(None, description="report_base_plus_day: part -> amount of its lines "
                                                               "that start from a report")


class OcpPublished(BaseModel):
    """The OCP the run publishes: ``report_base_plus_day`` (TDM#531, block v3: the report on its date B without the
    derivatives' future flows + their PV + the bonds' revaluation and the trades since B + the components outside the
    report), ``report_plus_outside`` (TDM#416: the report + the components outside it) or ``derived``; derived where no
    report unit covers. ``basis`` None: a run before v2 of the block (the pages show the derived OCP)."""

    basis: Literal["report_base_plus_day", "report_plus_outside", "derived"] | None = None
    base_date: date | None = Field(None, description="report_base_plus_day: the newest base date of its lines")
    by_ccy: dict[str, OcpPublishedCcy] = Field(default_factory=dict)
    by_book: list[OcpPublishedLine] = Field(default_factory=list)


OcpGapCode = Literal["no_report", "stale_report", "outside_without_terms", "books_outside_report",
                     "outside_double_count", "report_without_derivatives_split", "derivatives_nominal_fallback",
                     "base_older", "trades_not_loaded", "no_base_run", "trades_not_valued", "carried_forward_unit",
                     "trades_unknown_book", "derivatives_partial_pv", "derivatives_unknown_last_flow",
                     "off_report_excluded", "derivative_share", "balances_older_than_base", "balances_not_at_base",
                     "fx_unit_unconfirmed", "spot_future_unmatched", "spot_future_ambiguous", "spot_future_df1", "spot_future_partial",
                     "expired_future_report_nominal", "no_future_expiry", "no_future_pair", "no_quantity",
                     "no_future_notional", "sign_mismatch", "lot_mismatch", "ambiguous_future_quote", "no_future_quote"]
"""Every gap code the engine emits (``rules.ocp`` and ``publish.ocp_run``): a code
missing here failed the whole route (0.2.21: ``derivative_share`` and the balances' codes of DEC18)."""


class OcpGap(BaseModel):
    """What is missing for the published OCP to be trusted."""

    code: OcpGapCode
    text: str
    items: list[str] = Field(description="Scopes, books or position ids concerned (at most 50)")


class OcpBaseDayInputs(BaseModel):
    run_id: int | None
    bonds: int
    trades: int | None
    trades_missing_dates: list[date] = Field(default_factory=list)
    trades_last_report_ts: dict[str, datetime | None] = Field(default_factory=dict, description=(
        "Earlier business days in the trade window, by ISO date. The latest known source cut, or null if untimed."))


class OcpInputs(BaseModel):
    cash_units: int
    liabilities: int
    trade_terms: int
    base_days: dict[str, OcpBaseDayInputs] = Field(default_factory=dict)


class RunOcp(BaseModel):
    """The run's OCP (wave B2, TDM#59, ``publish.ocp_run``): the **published** OCP (TDM#416: the bank's report + the
    components outside it, derived where no report unit covers) and its ``gaps``, the OCP derived from positions by
    component, its reconciliation with the reported ``ocp`` and the OCP transfers. ``state`` no_report: no ``ocp``
    unit in force (derived only); not_computed: a run before B2. ``policy.source``: where each convention came from
    (the adapter's ``ocp_policy``, an owner decision, a provisional default); ``policy.provisional``: those neither
    decided nor given (TDM#60, TDM#180)."""

    run_id: int
    state: OcpState
    text: str
    as_of: date | None
    reporting_ccy: str
    components: list[dict[str, str]]
    sources: list[dict[str, str]] = Field(default_factory=list, description="source key -> its name on the pages")
    policy: dict[str, Any] | None
    published: OcpPublished = Field(default_factory=OcpPublished)
    gaps: list[OcpGap] = Field(default_factory=list)
    by_ccy: dict[str, dict[str, Any]] = Field(description="The desk's derived OCP: components, total, rate, total_rub")
    by_book: list[dict[str, Any]]
    lines: list[OcpLineOut]
    reconciliation: list[OcpComparison]
    derivatives_check: list[OcpDerivativesCheck] = Field(default_factory=list, description=(
        "report_base_plus_day (block v3): the report's derivative nominal against their PV on its date, per scope, "
        "currency and component"))
    parts: list[dict[str, str]] = Field(default_factory=list, description="part key -> its name on the pages (v3)")
    derivatives_pv: list[dict[str, Any]] = Field(default_factory=list, description=(
        "v3: the run's derivatives' PV per book, currency and kind with a value date after its date: the PV on the "
        "base date for a later run"))
    outside_report: list[dict[str, Any]] = Field(description="Derived OCP of books no report unit covers")
    transfers: list[OcpTransfer]
    report: dict[str, Any] = Field(description="The report's units in force and its number of rows")
    totals: dict[str, Any] | None
    notes: list[str]
    inputs: OcpInputs | None = None
    books: dict[str, dict[str, Any]] = Field(default_factory=dict, description=(
        "TDM#556: name, desk, book_type and entity of the published OCP's books without positions in the run (a book "
        "only the OCP report knows); the run's reference books have the others"))
    origins: list[OcpOrigin] = Field(default_factory=list, description=(
        "TDM#713: per published line derived from positions (``derived``, ``derived_stale_report``) its items down to "
        "the first source: each position, cash balance and funding liability with the valid date and file of the set "
        "it was read from and whether the set is carried forward; read for the run at request time, so a run computed "
        "before it has them too; empty for a block without such a line"))
    published_rows: list[dict[str, Any]] = Field(default_factory=list, description=(
        "TDM#567: ``published.by_book`` as the page data (``OCP.byBook``) and the history by day carry it: the same "
        "serializer, camelCase fields, ``baseKind`` under report_base_plus_day"))
    method_note: str | None = Field(None, description=(
        "TDM#567: why the published OCP is not on the current methodology (the report without the derivatives + "
        "their PV), null when it is"))
    left_out: list[str] = Field(default_factory=list, description=(
        "Elements of the run's block that do not fit this model, left out of the response so that the rest is "
        "still served (the path and the error type, never a value; the monitor's log has the same): empty when "
        "the whole block is served"))


class AggregateRow(BaseModel):
    key: dict[str, str | None]
    n_positions: int
    n_valued: int
    n_pnl: int
    pv_rub: float | None
    dv01_rub: float | None
    cs01_rub: float | None
    pnl: dict[str, float | None] = Field(description="Sums of the PnL components and total; null if none")


class Aggregates(BaseModel):
    run_id: int
    dims: list[str]
    rows: list[AggregateRow]


class RiskMissing(BaseModel):
    reason: Literal["not_valued", "reported_no_risk", "no_risk", "implausible", "no_curve", "no_spot", "no_curve_spot",
                    "ndf_no_terms", "ndf_unsupported"]
    text: str
    n: int
    ccy: str | None = Field(default=None, description="no_curve / no_spot / no_curve_spot: the currency without a "
                                                      "curve, a spot or both in the run (TDM#616)")


OFZ_BASIS = ("the OFZ basis to RUONIA OIS, RUB per bp, in the ofz_view 'basis' only (0 in 'kbd'): since 0.2.7 a fixed "
             "OFZ's risk to the KBD's par yields with RUONIA held (its KBD par risk), computed apart from its RUONIA "
             "risk in dv01_by_curve_rub['RUB RUONIA'] (TDM#213; in 0.2.6 the same risk again); a second factor, as "
             "CS01: never add it to the DV01. An OFZ-PK's spread to RUONIA; before 0.2.6, every OFZ's spread to RUONIA "
             "(ofz_spr01). Never an OFZ-IN's nominal proxy (dv01_ofz_in_proxy_rub)")
OFZ_SPREAD_KBD = ("a fixed OFZ's own spread risk to the KBD (0.2.6), RUB per bp; in the ofz_view 'kbd' also an OFZ-PK's "
                  "spread to RUONIA (its basis in 'basis'); 0 in a run before 0.2.6")
BY_CURVE = ("DV01 by curve, RUB per bp: the monitors' curve ids; an OFZ's KBD risk on RUB OFZ in the ofz_view 'kbd', its "
            "RUONIA risk on RUB RUONIA in 'basis' (since 0.2.7 computed apart from the basis; in 0.2.6 its KBD risk)")
OFZ_IN_PROXY = ("of which an OFZ-IN's nominal-rate proxy, RUB per bp (TDM#173): a linker core does not value yet (TDM#38), "
                "its duration on the KBD. Already in dv01_by_curve_rub (RUB RUONIA in the ofz_view 'basis', RUB OFZ in "
                "'kbd') and dv01_rub, never in ofz_basis_rub: a memo, not a risk to add")


class RiskTableRow(BaseModel):
    """One row of the table currency x instrument type (UI-02): a currency's total (``level`` ccy), a group of it
    (group) or an instrument kind (kind). DV01 is the block currency's own curves only."""
    ccy: str
    level: Literal["ccy", "group", "kind"]
    group: Literal["GOV", "SUB", "CORP", "DER", "MM", "OTH"] | None
    kind: str | None
    label: str | None
    n_positions: int = Field(description="positions of this currency (by the attribution rule)")
    n_legs_only: int = Field(description="positions of another currency with a risk here (attribution 'legs')")
    notional_ccy: float
    notional_rub: float
    mv_rub: float
    mv_ccy: float | None = Field(description="null without the currency's rate")
    dv01_rub: float = Field(description="DV01 on the curves of the row's currency, RUB per bp")
    dv01_ccy: float | None = Field(description="the same in the currency per bp; null without its rate")
    dv01_by_curve_rub: dict[str, float] = Field(description=BY_CURVE)
    dv01_foreign_rub: float = Field(description="risk on another currency's curves kept here (attribution "
                                    "'position'): in dv01_by_curve_rub, not in dv01_rub")
    ofz_basis_rub: float = Field(description=OFZ_BASIS)
    ofz_spread_kbd_rub: float = Field(description=OFZ_SPREAD_KBD)
    dv01_ofz_in_proxy_rub: float = Field(description=OFZ_IN_PROXY)
    cs01_rub: float
    fx_delta_ccy: float
    n_risk_missing: int = Field(description="positions whose risk is missing (never counted as a zero)")
    risk_missing: list[RiskMissing]


class RiskTableTotal(BaseModel):
    """Only what sums across currencies, in RUB."""
    n_positions: int
    notional_rub: float
    mv_rub: float
    dv01_by_curve_rub: dict[str, float] = Field(description=BY_CURVE)
    dv01_all_curves_rub: float = Field(description="the sum over curves of different currencies: not a currency's "
                                       "risk nor a hedge measure, labelled so")
    ofz_basis_rub: float = Field(description=OFZ_BASIS)
    ofz_spread_kbd_rub: float = Field(description=OFZ_SPREAD_KBD)
    dv01_ofz_in_proxy_rub: float = Field(description=OFZ_IN_PROXY)
    cs01_rub: float
    fx_delta_rub: float | None = Field(description="net FX delta at the run's rates; null when a rate is missing")
    n_risk_missing: int


class RiskTableKind(BaseModel):
    kind: str
    group: str
    label: str


class RiskTableColumn(BaseModel):
    """A column of the matrix (R38): an instrument kind present, with its total over all currencies (what sums,
    in RUB)."""
    kind: str
    group: str
    label: str
    n_positions: int
    notional_rub: float
    mv_rub: float
    dv01_by_curve_rub: dict[str, float] = Field(description=BY_CURVE)
    dv01_all_curves_rub: float = Field(description="the sum over curves of different currencies: labelled so")
    ofz_basis_rub: float = Field(description=OFZ_BASIS)
    ofz_spread_kbd_rub: float = Field(description=OFZ_SPREAD_KBD)
    dv01_ofz_in_proxy_rub: float = Field(description=OFZ_IN_PROXY)
    cs01_rub: float
    fx_delta_rub: float | None = Field(description="net FX delta at the run's rates (RUB rows left out); null when "
                                       "a rate is missing")
    n_risk_missing: int


class RiskTableMeasure(BaseModel):
    measure: Literal["dv01", "dv01_curve", "cs01", "ofz_basis", "ofz_spread_kbd", "fx_delta", "mv", "notional",
                     "n_positions"]
    label: str
    across_ccys: Literal["yes", "repr", "labelled"] = Field(
        description="whether the measure sums across currencies (the total row, in RUB): yes; repr only at the "
        "run's rates; labelled: sums, but over curves of different currencies, not a currency's risk")


class RiskTable(BaseModel):
    """The matrix currency x instrument type (R38): ``ccys`` its rows, ``columns`` the kinds present with their
    totals over all currencies; a cell is the ``rows`` entry of level ``kind`` (ccy, kind), a row total the entry
    of level ``ccy``, the corner ``total``."""
    run_id: int
    attribution: Literal["legs", "position"]
    attribution_rule: str
    attribution_provisional: bool = Field(description="the rule is provisional: the owner decides (UI-02)")
    cross_ccy_kinds: list[str] = Field(description="the kinds the attribution rule applies to")
    ofz_view: Literal["kbd", "basis"] = Field(description="how an OFZ's risk is shown (TDM#173, TDM#213): kbd, its KBD "
                                              "par risk on RUB OFZ with no basis (every field adds up once); basis, "
                                              "its RUONIA risk on RUONIA plus the OFZ basis apart (ofz_basis_rub: "
                                              "another factor, as CS01, not to add to the DV01)")
    ofz_view_rule: str
    ofz_view_note: str | None = Field(description="set when the view is approximate (a run before 0.2.6 in 'kbd'; in "
                                                  "'basis' an OFZ whose RUONIA risk is its basis again: a run of 0.2.6, "
                                                  "an OFZ off core)")
    n_basis_not_split: int = Field(description="RUB bonds discounted on the KBD for want of a RUONIA curve on the run's "
                                               "date (extra.curve_proxy): their basis is in the CS01, not apart")
    basis_not_split_note: str | None = Field(description="set when n_basis_not_split is not 0: «basis not split: no "
                                                         "RUONIA curve» (TDM#467)")
    kinds: list[RiskTableKind] = Field(description="the classification's kinds, in the table's order")
    measures: list[RiskTableMeasure] = Field(description="the matrix's measures (one shown at a time)")
    fx: dict[str, float | None]
    ccys: list[str] = Field(description="the matrix's rows: currencies, RUB first")
    columns: list[RiskTableColumn] = Field(description="the matrix's columns: the kinds present, in table order")
    rows: list[RiskTableRow]
    total: RiskTableTotal


class LatestRun(BaseModel):
    run_id: int
    business_date: date
    completed_at: datetime
    age_seconds: float


class Ready(BaseModel):
    status: Literal["ok"]
    schema_version: str | None
    latest_run: LatestRun | None
    adapter: str | None = Field(None, description="the private adapter: 'ok <name> <version> <fingerprint[:12]>' "
                                "or 'error <reason>' (ingestion off); null when not reported")


# ---- scenarios (S6)

class SpreadRules(BaseModel):
    """Credit spread shocks in bp, additive; mult scales the position's own spread (factor > 0)."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)  # "_all"/"_mult" only, not the names
    all: float | None = Field(None, alias="_all")
    mult: float | None = Field(None, alias="_mult")
    sector: dict[str, float] = {}
    issuer: dict[str, float] = {}
    rating: dict[str, float] = {}


class ScenarioDefinition(BaseModel):
    """The prototype scenario shape. curves: bp per RISK_BUCKETS pillar (11) or one number for all, per
    published curve. "RUB RUONIA" shifts OIS quotes. "RUB KEY" shifts MOEX KEYRATE swap quotes, calibrated on the
    scenario's RUONIA curve. "RUB OFZ" shifts the KBD par yields (an OFZ in RUONIA + basis moves its basis by
    RUB OFZ - RUB RUONIA). ofzSpread: OFZ Z-spread to RUONIA, bp; fx: % against RUB (+ = weaker rouble). Returned
    normalized: 11-pillar lists, zeros and empty entries left out."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    curves: dict[str, float | list[float]] = {}
    ofzSpread: float = 0
    spreads: SpreadRules | None = None
    fx: dict[str, float] = {}
    basis: dict[str, float] = Field(default={}, description="FX basis shift per currency, bp (core FXBASIS|<ccy>): "
                                    "exact repricing of FX derivatives only, the Taylor has no basis factor")


class ScenarioDefOut(BaseModel):
    scenario_id: str
    name: str
    kind: Literal["preset", "historical", "custom"]
    description: str | None
    ord: int
    definition: ScenarioDefinition
    definition_hash: str


class ScenarioDefList(BaseModel):
    scenarios: list[ScenarioDefOut]


class RiskPosition(BaseModel):
    position_id: str
    book_id: str
    secid: str | None
    name: str | None
    quality: str
    issuer: str | None
    issuer_group: str | None = Field(None, description="The issuer's group: the hub's group of the issuer, else its "
                                                        "display name; null without an issuer (TDM#72)")
    sector: str | None
    rating: str | None
    spread_kind: Literal["ofz", "credit"] | None
    spread_bp: float | None
    pv_rub: float
    delta: list[tuple[int, float]] = Field(description="[factor index, RUB per unit]: IR and CS per bp, "
                                                       "FX per 1 %; nonzero only")
    gamma: list[tuple[int, int, float]] = Field(description="[i, j, RUB per unit_i x unit_j], i <= j")


FX_SHOCK_LINEAR = ("Published OCP less the FX delta of non-linear derivatives. Included core-valued FX futures use "
                   "their core FX sensitivity expressed at the OCP rate in place of their nominal.")


class RiskOcpCcy(BaseModel):
    amount: float = Field(description="The published OCP of the currency, in the currency (+ long)")
    nonlinear: float = Field(description="Of it, the FX delta of the non-linear derivatives (options and positions with "
                                         "an FX gamma), in the currency")
    linear: float = Field(description=FX_SHOCK_LINEAR)
    rate: float | None = Field(None, description="RUB per unit of the currency (the OCP's rate); null: none in the run")


class RiskOcpLine(BaseModel):
    book: str | None = Field(None, description="null: an entity-level report unit, books are the books it holds")
    books: list[str]
    entity: str | None = None
    ccy: str
    amount: float
    nonlinear: float
    linear: float = Field(description=FX_SHOCK_LINEAR)


class RiskOcp(BaseModel):
    """Published OCP and adjusted linear exposure for the scenario screen's FX shock (TDM#577)."""

    available: bool = Field(description="false: the run has no published OCP, the screen falls back to the positions' "
                                        "FX deltas; reason says why")
    reason: str | None = None
    as_of: str | None = None
    basis: str | None = None
    method_note: str | None = Field(None, description="Why the OCP is not on the current methodology, as the OCP screen")
    by_ccy: dict[str, RiskOcpCcy]
    by_book: list[RiskOcpLine]
    nonlinear_ids: list[str] = Field(description="position_id of the non-linear derivatives (an option, a non-zero FX "
                                                 "gamma): shown apart from the linear part")
    approx_ids: list[str] = Field(default_factory=list, description="of nonlinear_ids: positions the OCP took at "
                                  "their amount (nominal), not at the FX delta subtracted: their share is approximate")
    missing_rate: list[str] = Field(description="currencies with an OCP and no rate in the run: no linear part for them")


class RiskPayload(BaseModel):
    """First-order and Hessian sensitivities of a run's valued positions, for the Taylor (T1) scenario
    estimate: x_i shock per factor, total = sum delta x + sum_(i<=j) (i == j ? 1/2 : 1) gamma x_i x_j."""

    run_id: int
    business_date: date
    buckets: list[str]
    curves: list[str] = Field(description="The curves a scenario may shock: the run's, those of the risk and "
                                          "the RUB curves core reprices (sorted)")
    factors: list[str] = Field(description="IR|<curve>|<bucket>, then CS, then FX|<ccy>")
    second_order: bool = Field(True, description="false: the run has no second derivatives yet (the first pass of the "
                               "history, TDM#627): every position's gamma is empty because it is not computed, not "
                               "because it is zero, and the Taylor estimate is linear; show it as such")
    positions: list[RiskPosition]
    ocp: RiskOcp | None = Field(None, description="The published OCP for the FX shock (TDM#577); absent from a payload "
                                                  "built outside the risk route")


class JobIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    base_run_id: int
    definition: ScenarioDefinition


class TaylorParts(BaseModel):
    rates: float
    spread: float
    fx: float
    convexity: float
    total: float


class ResultPosition(BaseModel):
    position_id: str
    book_id: str
    quality: str
    taylor: TaylorParts
    exact: float | None = Field(description="Exact repricing PnL, RUB; null when not covered")
    residual: float | None = Field(description="exact - taylor.total")
    code: str | None = Field(description="Why not covered: the fallback quality, core_<code>, base_mismatch")


class ResultTotals(BaseModel):
    taylor: float
    taylor_covered: float = Field(description="Taylor total of the positions with an exact value")
    exact: float | None
    residual: float | None
    blended: float = Field(description="exact of the covered positions + taylor of the others")
    n_positions: int
    n_exact: int


class MissingPosition(BaseModel):
    position_id: str
    reason: str


class ResultCoverage(BaseModel):
    status: Literal["complete", "partial"]
    n_positions: int
    n_exact: int
    missing: list[MissingPosition]


class ScenarioResult(BaseModel):
    method: str
    definition_hash: str
    taylor_second_order: bool = Field(True, description="false: the base run has no second derivatives yet (TDM#627), so "
                                      "the Taylor estimate of every position is linear; the exact repricing is not "
                                      "affected")
    coverage: ResultCoverage
    totals: dict[str, ResultTotals] = Field(description="Per book and _total")
    positions: list[ResultPosition]


class ScenarioJob(BaseModel):
    job_id: int
    base_run_id: int
    definition_hash: str
    definition: ScenarioDefinition
    status: Literal["queued", "running", "done", "failed"]
    requested_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
    error: str | None
    result: ScenarioResult | None


class RunScenarioCoverage(BaseModel):
    status: Literal["complete", "partial"]
    n_positions: int
    n_exact: int


class RunScenarioJob(BaseModel):
    """A scenario's latest job on the run: its result's totals and coverage, without the positions (the job's own
    ``GET /api/v1/scenario-jobs/{job_id}`` has them)."""

    job_id: int
    status: Literal["queued", "running", "done", "failed"]
    requested_at: datetime
    finished_at: datetime | None
    error: str | None
    totals: dict[str, ResultTotals] | None = Field(description="Per book and _total; null until done")
    coverage: RunScenarioCoverage | None


class RunScenario(BaseModel):
    scenario_id: str
    name: str
    kind: Literal["preset", "historical", "custom"]
    definition_hash: str | None = Field(description="null: a stored definition this code refuses")
    job: RunScenarioJob | None = Field(description="null: not queued on this run (yet) by this code and core")


class RunScenarioResults(BaseModel):
    """The exact repricing of every active scenario on a run (TDM#71): the autopilot queues them on the newest
    default run, the scenario worker of ``desk serve`` runs them one by one."""

    run_id: int
    method: str
    scenarios: list[RunScenario]


class BondHistoryPoint(BaseModel):
    date: date
    clean_price: float | None = Field(None, description="% of face; basis in price_basis")
    ytm: float | None = Field(None, description="%, annual: MOEX effective yield to yield_date, else the run's; "
                              "if flagged, recalculated by the core at T+1 or null")
    yield_note: str | None = Field(None, description="Why the core recalculated the flagged quote or could not do so")
    yield_source: Literal["core"] | None = Field(None, description="Core recalculation of flagged market analytics")
    yield_manual_override: bool | None = Field(None, description="The hub's manual redemption correction is available")
    duration_days: float | None = Field(None, description="Macaulay duration of the recalculated quote, in days")
    z_spread_bp: float | None = Field(None, description="Z-spread to the desk run's discount curve, or to the day's KBD "
                                      "for a flagged RUB quote recalculated by the core")
    g_spread_bp: float | None = Field(None, description="MOEX's, or to the day's KBD for a flagged RUB quote "
                                      "recalculated by the core")
    accrued: float | None = None
    volume_rub: float | None = None
    source: str | None = Field(None, description="market, market + desk run, desk run")
    face_amount: float | None = Field(None, description="the desk's face in the bond's currency, all books; null "
                                      "on a day without a default run")
    tenor_y: float | None = Field(None, description="years to yield_date (offer or maturity), else to maturity")
    curve_rate: float | None = Field(None, description="%, the KBD of the date at tenor_y (RUB bonds with known "
                                     "coupons)")
    spread_to_curve_bp: float | None = Field(None, description="ytm - curve_rate")
    price_basis: str | None = Field(None, description="legal_close, close or waprice (the runs' order)")
    yield_date: date | None = Field(None, description="the date the selected yield runs to: the offer or maturity")
    moex_zspread_bp: float | None = Field(None, description="MOEX's Z-spread to the KBD")
    icpi: float | None = Field(None, description="MOEX yields ICPI (linkers), verbatim")
    ir: float | None = Field(None, description="MOEX yields IR (linkers), verbatim")
    bei: float | None = Field(None, description="MOEX yields BEI (linkers), verbatim")
    origin: str | None = Field(None, description="where the market fields come from: hub (the hub's history API) "
                               "or snapshot (a cached eod_final snapshot)")


class BondHistory(BaseModel):
    """The history of an issue for the monitors (DATA_CONTRACT §6): every quoted day of the market history
    (``md_bond_day``: the hub's history API, from 2024-01-03, else the cached hub snapshots, ``history_days`` deep)
    merged with the desk's default runs that hold it; the curve rate is the KBD at the bond's term. Empty, not 404,
    when the issue is unknown."""

    instrument_id: str | None
    isin: str | None
    name: str | None
    ccy: str | None
    curve: str | None
    spread_to_curve_note: str | None
    series: list[BondHistoryPoint]


# ---- the forward carry (TDM#66, ``scenario.carry``): camelCase, as the concept pages' bodies
CarryFundingState = Literal["funded", "not_funded", "problem", "not_configured", "not_valued"]
CarrySource = Literal["adapter", "settings", "settings_override", "default", "contract", "none"]


class CarryCcyAmounts(BaseModel):
    """A position's amounts in its own currency (``CarryPosition.inCcy``): the RUB amounts at the run's rate
    (``fxRate``, held to the horizon); the funding the lines' own interest when they are in that currency."""

    carry: float | None
    coupon: float | None
    pull: float | None
    rolldown: float | None
    spreadRoll: float | None
    funding: float | None
    net: float | None


class CarryPosition(BaseModel):
    """One position's carry to the horizon, RUB, signed (``inCcy``: in its currency).
    Bond carry is ``coupon + pull + rolldown + spreadRoll``. Derivative carry is core's forward change in
    value plus roll-down with spot held. Carry is null with ``code`` when there is no forecast."""

    positionId: str
    bookId: str
    entity: str | None
    secid: str | None
    ccy: str | None
    kind: str | None = Field(description="Instrument kind of the risk table (``concepts.instr_kind``)")
    quality: str | None
    carry: float | None = Field(description="The whole change of value to the horizon: core horizon_pnl_rub "
                                "with any bond spreadRoll. The screen's «Кэрри» column")
    coupon: float | None = Field(description="For bonds, coupons received plus the change in accrued coupon")
    pull: float | None = Field(description="For bonds, the clean price's drift on today's forwards "
                               "at the held spread (the pull to par)")
    rolldown: float | None = Field(description="Core's rolldown_rub: the curve keeping its shape")
    received: float | None = Field(default=None, description="Signed derivative cash flows through the horizon in "
                                   "RUB at the run's spot, without discounting or reinvestment. Only for derivatives")
    funding: float | None = Field(description="Funding over (run date, horizon], RUB (negative: a cost); 0 when the "
                                  "position is not funded on its MV, null when unknown or not configured")
    net: float | None = Field(description="carry + funding; null while either is")
    dv01: float | None = Field(None, description="The run row's DV01, RUB per bp (as the monitor shows it); null "
                               "for a position the run did not value")
    cs01: float | None = Field(None, description="The run row's spread risk, RUB per bp: its CS01 (credit), else its "
                               "OFZ spread risk (ofz_spr01); for a floater the spread is its DM's")
    notionalRub: float | None = Field(None, description="The run row's signed notional in RUB, null when unknown")
    fxRate: float | None = Field(None, description="RUB per unit of ccy the run used (its mv_rub / mv; 1 for RUB), "
                                 "held to the horizon: inCcy = the RUB amounts / fxRate")
    inCcy: CarryCcyAmounts | None = Field(None, description="carry, coupon, pull, rolldown, spreadRoll, funding, net "
                                          "in the position's currency (ccy), beside the RUB fields")
    fundingState: CarryFundingState
    fundingSource: CarrySource = Field(description="The rule that priced the funding (the line's rule_source, "
                                       "TDM#237): adapter, settings, settings_override, default (the settings' "
                                       "market default rate), contract (an HTM lot's own rate); none without a line")
    fundingRate: str | None = None
    fundingRuleId: str | None = Field(None, description="The rule's id (the line's rule_id)")
    fundingNote: str | None = None
    spreadRoll: float | None = Field(None, description="spread=curve: CS01 x spreadRollBp (first order), included in "
                                     "carry; null when the spread is held (spreadCurve says why) or spread=held")
    spreadRollBp: float | None = Field(None, description="The spread's roll along its peers' curve to the horizon, bp: "
                                       "curve(tenor at the horizon) - curve(tenor now)")
    spreadCurve: str | None = Field(None, description="spread=curve: the rating grade whose peer curve it rolled on "
                                    "(«A (для A+)»: a neighbouring grade's), or why the spread is held: no_rating, "
                                    "no_peer_curve, ofz_held, floater_held, perpetual_held, not_rub, redeemed, no_cs01, no_quote, "
                                    "not_covered. Null for derivatives")
    carryMethod: Literal["core", "redeemed", "derivative"] | None = Field(
        None, description="core: bond horizon_portfolio. Redeemed: a bond's cash received less its starting dirty PV. "
        "Derivative: core trade horizon with spot held, coupon and pull null. Null without a forecast")
    code: str | None = Field(description="Why there is no carry forecast: valuation quality, not_a_bond (missing "
                             "security or quantity), base_mismatch, no_horizon (core gave no trade horizon), "
                             "or core_<code>. Null when covered")
    detail: str | None = None


class CarrySums(BaseModel):
    """A group's sums, RUB. ``net = carry + funding + fundingNoCarry + fundingBookLevel`` (= ``carry +
    fundingTotal``; a null part counts 0) whenever ``net`` is not null."""

    carry: float | None = Field(description="Sum of carry over covered bonds and derivatives")
    coupon: float | None
    pull: float | None
    rolldown: float | None
    spreadRoll: float | None
    dv01: float | None = Field(None, description="Sum of the positions' DV01 (every position that has one)")
    cs01: float | None = Field(None, description="Sum of the positions' cs01 (every position that has one)")
    funding: float | None = Field(description="Known funding of positions with a carry forecast; null while funding "
                                  "is not computed for the run")
    fundingNoCarry: float | None = Field(description="Known funding of positions without a carry forecast; null "
                                         "while funding is not computed for the run")
    fundingBookLevel: float | None = Field(description="Funding lines without a position (cash balances, an "
                                           "entity's cash): a book, an entity, a currency and the total have them; "
                                           "null while the funding is not computed")
    fundingTotal: float | None = Field(None, description="funding + fundingNoCarry + fundingBookLevel. Null when "
                                       "funding is unavailable for the run or all positions are missing funding "
                                       "and there are no cash funding lines")
    net: float | None = Field(description="carry + fundingTotal; null when either is null")
    netKnown: float | None = Field(None, description="Sum of carry + funding of the positions that have both")
    missingFundingNotionalRub: float | None = Field(None, description="Sum of absolute known RUB notionals of "
                                                    "positions with missing funding in a computed run; null "
                                                    "when none of those notionals is known")
    nPositions: int
    nCovered: int
    nNotCovered: int
    nFunded: int
    nFundingMissing: int
    nCoveredNoFunding: int = Field(0, description="Covered positions whose funding is unknown")
    nNoCarryNoFunding: int = Field(0, description="Positions without a carry forecast whose funding is unknown "
                                   "in a computed run")
    nFundingMissingWithNotional: int = Field(0, description="Positions with missing funding and a known notional "
                                            "in a computed run")


class CarryMeeting(BaseModel):
    date: date
    effective: date
    estimated: bool
    stepBp: float = Field(description="The key-rate step requested for this meeting, bp (the steps parameter maps to "
                          "the meetings in this order; 0 with ks=flat or none given); applied from the effective "
                          "date when inHorizon")
    inHorizon: bool = Field(True, description="The meeting takes effect by the horizon (its step applies)")


class CarryOut(BaseModel):
    """The forward carry of a run to a horizon (TDM#66, ``scenario.carry``): «Кэрри» (coupon, pull, roll-down) and
    «Фондирование» apart, «Нетто» their sum (TDM#168), per position and by book, entity, currency and kind."""

    method: str
    runId: int
    asOf: date
    horizonDate: date
    days: int
    reportingCcy: str
    ks: Literal["flat", "steps"]
    spread: Literal["held", "curve"]
    spreadCurves: list[dict[str, Any]] = Field(description="spread=curve: the peer curves by rating grade (grade, "
                                               "issues, points [tenor years, median G-spread bp])")
    meetings: list[CarryMeeting] = Field(description="The CBR meetings that take effect within a year of asOf (or to "
                                         "the horizon when later), in order; steps map to them in this order, those "
                                         "with inHorizon false do not apply")
    keyRatePath: list[dict[str, Any]] = Field(description="The key rate from each date on, %: the run date's, then "
                                              "after each step (ks=steps)")
    fundingStatus: Literal["computed", "not_configured", "invalid_config", "failed"]
    fundingText: str
    positions: list[CarryPosition]
    totals: CarrySums
    byBook: dict[str, CarrySums]
    byEntity: dict[str, CarrySums]
    byCcy: dict[str, CarrySums]
    byKind: dict[str, CarrySums]
    fundingBookLevel: list[dict[str, Any]] = Field(description="Funding lines without a position (cash balances)")
    fundingProblems: list[dict[str, Any]]
    provisional: list[str] = Field(description="Funding policy fields at the engine's provisional default")
    notes: list[str] = Field(description="The assumptions of the forecast")
