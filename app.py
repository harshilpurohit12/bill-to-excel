"""Streamlit UI for Bill se Excel (Indian GST Bill -> Verified Excel)."""

from __future__ import annotations

import os
from datetime import datetime

import streamlit as st
from dotenv import load_dotenv

from core import (
    BillData,
    ConfigurationError,
    ValidationBlockedError,
    WarningConfirmationRequired,
    delete_bill,
    export_to_excel,
    extract_bill_data,
    init_db,
    list_bills,
    prepare_image,
    save_bill,
    validate_bill,
)

load_dotenv()

DB_PATH = os.getenv("BILLS_DB_PATH", "bills.db")

st.set_page_config(
    page_title="Bill se Excel — Indian GST Ledger",
    page_icon="🧾",
    layout="wide",
)


def _num_val(v: float | None) -> str:
    return "" if v is None else f"{v:.2f}"


def _parse_optional_float(raw: str, label: str) -> tuple[float | None, str | None]:
    stripped = raw.strip()
    if not stripped:
        return None, None
    try:
        return round(float(stripped), 2), None
    except ValueError:
        return None, f"{label} must be a valid number or blank."


def main() -> None:
    st.title("🧾 Bill se Excel")
    st.caption("Upload Indian GST bill photos, verify extracted fields, and export formula-safe Excel.")

    conn = init_db(DB_PATH)

    if "extracted_bill" not in st.session_state:
        st.session_state.extracted_bill = None
    if "prepared_meta" not in st.session_state:
        st.session_state.prepared_meta = None
    if "ai_meta" not in st.session_state:
        st.session_state.ai_meta = None

    col_left, col_right = st.columns([1, 1.2], gap="large")

    with col_left:
        st.subheader("1. Upload Bill Photo (JPG / PNG)")
        uploaded = st.file_uploader("Choose a GST bill image", type=["jpg", "jpeg", "png"])

        if uploaded is not None:
            raw_bytes = uploaded.getvalue()
            prepared = prepare_image(raw_bytes)
            st.session_state.prepared_meta = prepared

            st.image(
                prepared.image_bytes,
                caption=(
                    f"Normalized (EXIF corrected): {prepared.width}×{prepared.height} px "
                    f"(original {prepared.original_width}×{prepared.original_height} px)"
                ),
                use_container_width=True,
            )

            if st.button("Extract Data with Vision AI", type="primary", use_container_width=True):
                with st.spinner("Reading GST bill..."):
                    try:
                        bill, provider, model_name = extract_bill_data(
                            prepared.image_bytes, prepared.mime_type
                        )
                        st.session_state.extracted_bill = bill
                        st.session_state.ai_meta = f"{provider} ({model_name})"
                        st.success(f"Extracted using {provider} ({model_name}). Please verify below.")
                    except ConfigurationError as exc:
                        st.error(str(exc))
                    except Exception as exc:
                        st.error(f"Extraction failed: {exc}")

    with col_right:
        st.subheader("2. Verify & Edit Bill Details")
        if st.session_state.ai_meta:
            st.caption(f"Last extracted via: {st.session_state.ai_meta}")

        current = st.session_state.extracted_bill or BillData()

        with st.form("bill_verify_form"):
            supplier_name = st.text_input("Supplier Name *", value=current.supplier_name or "")
            c1, c2 = st.columns(2)
            with c1:
                gstin = st.text_input("Seller GSTIN *", value=current.gstin or "")
                invoice_no = st.text_input("Invoice Number *", value=current.invoice_no or "")
            with c2:
                invoice_date = st.text_input(
                    "Invoice Date (YYYY-MM-DD) *",
                    value=current.invoice_date or "",
                    placeholder="2026-03-31",
                )
                total_str = st.text_input("Total Amount (₹) *", value=_num_val(current.total))

            st.markdown("**Tax & Charge Breakdown** (leave blank if missing/unreadable)")
            a1, a2, a3 = st.columns(3)
            with a1:
                taxable_str = st.text_input("Taxable Amount", value=_num_val(current.taxable_amount))
                other_str = st.text_input("Other Charges (+/-)", value=_num_val(current.other_charges))
            with a2:
                cgst_str = st.text_input("CGST", value=_num_val(current.cgst))
                round_str = st.text_input("Round Off (+/-)", value=_num_val(current.round_off))
            with a3:
                sgst_str = st.text_input("SGST", value=_num_val(current.sgst))
                igst_str = st.text_input("IGST", value=_num_val(current.igst))

            confirm_warnings = st.checkbox(
                "Confirm and save even if validation warnings appear",
                value=False,
            )
            submitted = st.form_submit_button("Validate & Save to SQLite", type="primary")

        if submitted:
            parse_errors: list[str] = []
            parsed_nums: dict[str, float | None] = {}
            for key, raw_val, label in [
                ("taxable_amount", taxable_str, "Taxable Amount"),
                ("cgst", cgst_str, "CGST"),
                ("sgst", sgst_str, "SGST"),
                ("igst", igst_str, "IGST"),
                ("other_charges", other_str, "Other Charges"),
                ("round_off", round_str, "Round Off"),
                ("total", total_str, "Total Amount"),
            ]:
                val, err = _parse_optional_float(raw_val, label)
                if err:
                    parse_errors.append(err)
                parsed_nums[key] = val

            if parse_errors:
                for err in parse_errors:
                    st.error(err)
            else:
                edited_bill = BillData(
                    supplier_name=supplier_name or None,
                    gstin=gstin or None,
                    invoice_no=invoice_no or None,
                    invoice_date=invoice_date or None,
                    **parsed_nums,
                )
                st.session_state.extracted_bill = edited_bill
                validation = validate_bill(edited_bill, conn=conn)

                for err in validation.errors:
                    st.error(f"Error: {err}")
                for warn in validation.warnings:
                    st.warning(f"Warning: {warn}")

                if not validation.errors:
                    try:
                        bill_id, _ = save_bill(
                            conn,
                            edited_bill,
                            confirm_warnings=confirm_warnings,
                        )
                        st.success(f"Saved bill #{bill_id} to SQLite ledger.")
                    except WarningConfirmationRequired:
                        st.info(
                            "Warnings detected above. Tick the confirmation checkbox and click Save again to proceed."
                        )
                    except ValidationBlockedError as exc:
                        st.error(str(exc))

    st.divider()
    st.subheader("3. Saved Bills & Excel Export")
    bills = list_bills(conn)

    if not bills:
        st.info("No bills saved yet. Upload a bill photo or enter bill details above.")
    else:
        xlsx_bytes = export_to_excel(bills)
        filename = f"gst_bills_{datetime.now().strftime('%Y%m%d_%H%M%S')}.xlsx"
        st.download_button(
            label=f"Download Excel ({len(bills)} bills)",
            data=xlsx_bytes,
            file_name=filename,
            mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            type="primary",
        )
        st.dataframe(bills, use_container_width=True, hide_index=True)

        with st.expander("Delete a saved bill"):
            del_id = st.selectbox("Select bill ID to remove", [b["id"] for b in bills])
            if st.button("Delete Selected Bill"):
                if delete_bill(conn, int(del_id)):
                    st.success(f"Deleted bill #{del_id}.")
                    st.rerun()


if __name__ == "__main__":
    main()
