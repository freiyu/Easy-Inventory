//! The API client against the real EZI backend on the TEST database. Ignored by default: it needs a server that
//! was started on an empty ezi_test, and it creates data (fake only). Run it with:
//!   cd backend && E2E_PORT=4101 npm run e2e:server        (rebuilds ezi_test, never ezi_dev)
//!   cd desktop && EZI_TEST_URL=127.0.0.1:4101 cargo test -p ezi-core --test real_backend -- --ignored --nocapture

use ezi_core::api::{Client, ErrorCode, Password, Role};
use ezi_core::api::Lang;
use ezi_core::forms::{self, ReceiveLineFields};
use ezi_core::models::AssetStatus;
use ezi_core::models::{AdjustmentInput, GroupInput, GroupRow, ImportStatus, ItemInput, LoanInput, LoanStatus, NewItemInput, StockStatus, PurchaseInput, PurchaseLineInput, PurchaseStatus, ReturnInput, StockLineInput, StockMoveInput, SupplierInput, SupplierRow};
use serde_json::{json, Value};

const PNG: [u8; 8] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

#[test]
#[ignore = "needs a backend on an empty ezi_test, see the file header"]
fn the_client_works_against_the_real_backend() {
    let url = std::env::var("EZI_TEST_URL").expect("set EZI_TEST_URL, for example 127.0.0.1:4101");
    let admin = Client::new(&url).unwrap();

    // First-run setup, then a wrong and a right password.
    assert!(admin.needs_setup().unwrap(), "start the backend on an empty ezi_test");
    admin.create_first_admin("Admin Rust", "admin@rust.test", &Password::new("admin-pass-1")).unwrap();
    assert!(!admin.needs_setup().unwrap());
    let wrong = admin.login("admin@rust.test", &Password::new("wrong-pass")).unwrap_err();
    assert!(wrong.is_unauthenticated() && !admin.has_session(), "{wrong:?}");
    let me = admin.login("admin@rust.test", &Password::new("admin-pass-1")).unwrap();
    assert_eq!((me.role, me.must_change_password), (Role::Admin, false));
    assert_eq!(admin.me().unwrap().email, "admin@rust.test");

    // Master data through the generic helpers, a server rule error and a validation error with field messages.
    let cat: Value = admin.post("/categories", &json!({ "name": "Kantor", "code": "KTR" })).unwrap().data;
    let sub: Value = admin.post("/subcategories", &json!({ "name": "Elektronik", "code": "ELK" })).unwrap().data;
    let sup: Value = admin.post("/suppliers", &json!({ "name": "Toko Rust" })).unwrap().data;
    let dup = admin.post::<Value, _>("/categories", &json!({ "name": "Lain", "code": "KTR" })).unwrap_err(); // a category code must be unique
    assert_eq!(dup.code(), Some(&ErrorCode::Conflict), "{dup:?}");
    let invalid = admin.post::<Value, _>("/suppliers", &json!({ "name": "" })).unwrap_err();
    assert_eq!(invalid.code(), Some(&ErrorCode::Validation));
    assert!(invalid.fields().contains_key("name"), "{:?}", invalid.fields());

    let item: Value = admin
        .post("/items", &json!({ "name": "Proyektor Rust", "categoryId": cat["id"], "subcategoryId": sub["id"], "unit": "pcs", "openingStock": 3, "minimumStock": 1, "lastPurchasePrice": 1000, "supplierId": sup["id"] }))
        .unwrap()
        .data;
    let id = item["id"].as_i64().unwrap();
    assert_eq!(item["code"], "KTR-ELK-0001");

    // Dashboards: numbers are checked against the item list, an independent route to the same data.
    for (name, stock) in [("Kabel Rust", 1), ("Lampu Rust", 0)] {
        admin.post::<Value, _>("/items", &json!({ "name": name, "categoryId": cat["id"], "subcategoryId": sub["id"], "unit": "pcs", "openingStock": stock, "minimumStock": 1, "lastPurchasePrice": 500, "supplierId": sup["id"] })).unwrap();
    }
    let d = admin.dashboard().unwrap();
    assert!(d.staff.is_none());
    let a = d.admin.unwrap();
    let items = admin.get::<Vec<Value>>("/items", &[("pageSize", "100")]).unwrap().data;
    let count = |status: &str| items.iter().filter(|i| i["status"] == "Active" && i["stockStatus"] == status).count() as i64;
    assert_eq!((a.stock.safe, a.stock.low, a.stock.out), (count("Safe"), count("Low"), count("Out")));
    assert_eq!((a.stock.safe, a.stock.low, a.stock.out, a.total_items(), a.pending_approvals), (1, 1, 1, 3, 0));
    let names: Vec<&str> = a.needs_attention.iter().map(|i| i.name.as_str()).collect();
    assert_eq!(names, ["Lampu Rust", "Kabel Rust"], "out of stock first, then low");

    // The typed item calls: paging, a stock filter and a search, with the same meta the web app reads.
    let page2 = admin.items(&[("page", "2"), ("pageSize", "2"), ("sort", "name:asc")]).unwrap();
    assert_eq!((page2.data.len(), page2.meta.as_ref().map(|m| (m.page, m.page_size, m.total))), (1, Some((2, 2, 3))));
    let low = admin.items(&[("stockStatus", "Low")]).unwrap().data;
    assert_eq!(low.iter().map(|i| i.name.as_str()).collect::<Vec<_>>(), ["Kabel Rust"]);
    assert_eq!(admin.items(&[("search", "lampu")]).unwrap().data.len(), 1);
    assert_eq!(admin.name_options("/categories").unwrap().iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), ["Kantor"]);
    let detail = admin.item(id).unwrap();
    assert_eq!((detail.qr_value(), detail.current_stock, detail.movements.len()), (Some("KTR-ELK-0001"), Some(3), 1)); // one opening-stock adjustment

    // A list with paging meta and a query, a photo upload and download, and an Excel download.
    let list = admin.get::<Vec<Value>>("/items", &[("page", "1"), ("pageSize", "8"), ("search", "proyektor")]).unwrap();
    assert_eq!(list.data.len(), 1);
    assert_eq!((list.meta.as_ref().map(|m| m.total), list.meta.as_ref().map(|m| m.page_size)), (Some(1), Some(8)));
    let mut png = PNG.to_vec();
    png.extend([1, 2, 3, 4]);
    let up = admin.put_file::<Value>(&format!("/items/{id}/photo"), png.clone(), "image/png").unwrap();
    assert!(up.data["photoVersion"].as_str().unwrap().ends_with(".png"));
    assert_eq!(admin.get_bytes(&format!("/items/{id}/photo")).unwrap(), png);
    let bad = admin.put_file::<Value>(&format!("/items/{id}/photo"), b"plain text".to_vec(), "image/jpeg").unwrap_err();
    assert_eq!(bad.code(), Some(&ErrorCode::Validation), "{bad:?}");
    let xlsx = admin.get_file("/export/items", &[]).unwrap();
    assert!(xlsx.file_name.starts_with("ezi-items-") && xlsx.file_name.ends_with(".xlsx"), "{}", xlsx.file_name);
    assert_eq!(&xlsx.bytes[..2], b"PK");

    // A Staff account with a temporary password: forced change, then a normal login that sees no admin fields.
    let created: Value = admin.post("/users", &json!({ "name": "Staf Rust", "email": "staf@rust.test", "role": "Staff" })).unwrap().data;
    let temp = created["tempPassword"].as_str().unwrap().to_string();
    let staff = Client::new(&url).unwrap();
    assert!(staff.login("staf@rust.test", &Password::new(temp)).unwrap().must_change_password);
    staff.change_password(None, &Password::new("staf-pass-1")).unwrap();
    assert!(!staff.login("staf@rust.test", &Password::new("staf-pass-1")).unwrap().must_change_password);
    let forbidden = staff.get::<Value>("/users", &[]).unwrap_err();
    assert_eq!(forbidden.code(), Some(&ErrorCode::Forbidden));
    let seen: Value = staff.get::<Value>(&format!("/items/{id}"), &[]).unwrap().data;
    assert!(seen.get("code").is_none() && seen.get("currentStock").is_none(), "Staff must not get code or stock: {seen}");
    assert_eq!(seen["barcode"], "KTR-ELK-0001", "Staff get only the QR value, in the `barcode` field");
    let staff_item = staff.item(id).unwrap();
    assert_eq!((staff_item.code.as_deref(), staff_item.qr_value(), staff_item.current_stock, staff_item.movements.len()), (None, Some("KTR-ELK-0001"), None, 0));
    assert!(staff_item.photo_version.is_some(), "Staff see the photo version");
    assert_eq!(staff.item_photo(id).unwrap().len(), 12, "Staff can download the photo");
    let no_write = staff.put_file::<Value>(&format!("/items/{id}/photo"), png, "image/png").unwrap_err();
    assert_eq!(no_write.code(), Some(&ErrorCode::Forbidden));

    // The Staff dashboard has their own loans and counts, and nothing about stock numbers.
    let sd = staff.dashboard().unwrap();
    assert!(sd.admin.is_none());
    let st = sd.staff.unwrap();
    assert_eq!((st.active_items, st.requestable, st.overdue_count, st.active_loans.len()), (3, 2, 0, 0));
    assert!(st.overdue_first.is_none());

    // Item writes through the typed calls: create, edit, deactivate, activate, delete, and the history rule.
    let input = |name: &str| ItemInput {
        name: name.into(), category_id: cat["id"].as_i64().unwrap(), subcategory_id: sub["id"].as_i64().unwrap(), unit: "pcs".into(), opening_stock: 0,
        minimum_stock: 1, last_purchase_price: 100, supplier_id: None, location: "Gudang".into(), status: "Active".into(), notes: "".into(),
    };
    let made = admin.create_item(&input("Item Baru")).unwrap();
    assert_eq!((made.code.as_deref(), made.current_stock), (Some("KTR-ELK-0004"), Some(0)));
    let renamed = admin.update_item(made.id, &ItemInput { name: "Item Ubah".into(), minimum_stock: 4, ..input("Item Ubah") }).unwrap();
    assert_eq!((renamed.name.as_str(), renamed.minimum_stock), ("Item Ubah", Some(4)));
    admin.set_item_active(made.id, false).unwrap();
    assert_eq!(admin.item(made.id).unwrap().status, "Inactive");
    assert!(staff.item(made.id).unwrap_err().code() == Some(&ErrorCode::NotFound), "Staff never see inactive items");
    admin.set_item_active(made.id, true).unwrap();
    assert_eq!(admin.item(made.id).unwrap().status, "Active");
    assert_eq!(admin.delete_item(id).unwrap_err().code(), Some(&ErrorCode::Conflict), "an item with history cannot be deleted");
    let invalid_item = admin.create_item(&ItemInput { name: "".into(), ..input("x") }).unwrap_err();
    assert_eq!(invalid_item.code(), Some(&ErrorCode::Validation));
    admin.delete_item(made.id).unwrap();
    assert_eq!(admin.item(made.id).unwrap_err().code(), Some(&ErrorCode::NotFound));
    // Staff cannot write, import or export.
    assert_eq!(staff.create_item(&input("Nope")).unwrap_err().code(), Some(&ErrorCode::Forbidden));
    assert_eq!(staff.import_preview("name\nx\n").unwrap_err().code(), Some(&ErrorCode::Forbidden));
    assert_eq!(staff.export_items(&[]).unwrap_err().code(), Some(&ErrorCode::Forbidden));
    assert_eq!(staff.remove_item_photo(id).unwrap_err().code(), Some(&ErrorCode::Forbidden));

    // Photo removal, then the CSV import: a preview saves nothing, the confirm creates only the ready rows.
    admin.remove_item_photo(id).unwrap();
    assert_eq!(admin.item_photo(id).unwrap_err().code(), Some(&ErrorCode::NotFound));
    admin.remove_item_photo(id).unwrap(); // nothing to remove is fine
    let csv = "name,category,subcategory,unit,opening_stock\nKertas HVS,Kantor,ELK,ream,10\nKabel Rust,Kantor,ELK,pcs,1\nPenggaris,Gudang Baru,ELK,kardus,1\n";
    let before = admin.items(&[("pageSize", "1")]).unwrap().meta.unwrap().total;
    let preview = admin.import_preview(csv).unwrap();
    assert_eq!((preview.ready, preview.skipped, preview.errors, preview.created), (1, 1, 1, 0));
    assert_eq!(preview.rows.iter().map(|r| r.status).collect::<Vec<_>>(), [ImportStatus::Ready, ImportStatus::Skipped, ImportStatus::Error]);
    assert_eq!(admin.items(&[("pageSize", "1")]).unwrap().meta.unwrap().total, before, "a preview saves nothing");
    let done = admin.import_confirm(csv).unwrap();
    assert_eq!(done.created, 1);
    assert_eq!(admin.items(&[("search", "kertas")]).unwrap().data.len(), 1);
    let export = admin.export_items(&[("search", "kertas")]).unwrap();
    assert!(export.file_name.ends_with(".xlsx") && export.bytes.starts_with(b"PK"));

    // Master data through the typed calls the screens use: create, list with the row shape, edit, deactivate, activate, delete,
    // and the server's rules (a used record cannot be deleted, a duplicate code is refused, a bad email is refused, Staff cannot write).
    let rows = |base: &str| admin.get::<Vec<GroupRow>>(base, &[("search", "Ruang")]).unwrap().data;
    let group = |name: &str, code: &str| forms::group(Lang::En, name, code, "Uji", "Active").unwrap();
    admin.save_record("/categories", None, &group("Ruang Rapat", "rap")).unwrap();
    let made = rows("/categories");
    assert_eq!((made.len(), made[0].code.as_str(), made[0].item_count, made[0].status.as_str()), (1, "RAP", 0, "Active"), "the code is kept in capitals");
    let rap = made[0].id;
    admin.save_record("/categories", Some(rap), &GroupInput { name: "Ruang Rapat 2".into(), ..group("x", "rap") }).unwrap();
    assert_eq!(rows("/categories")[0].name, "Ruang Rapat 2");
    let dup = admin.save_record("/categories", None, &group("Lain", "KTR")).unwrap_err();
    assert_eq!(dup.code(), Some(&ErrorCode::Conflict), "a category code is unique: {dup:?}");
    admin.set_record_active("/categories", rap, false).unwrap();
    assert_eq!(rows("/categories")[0].status, "Inactive");
    admin.set_record_active("/categories", rap, true).unwrap();
    assert_eq!(rows("/categories")[0].status, "Active");
    admin.delete_record("/categories", rap).unwrap();
    assert!(rows("/categories").is_empty());
    let used = admin.get::<Vec<GroupRow>>("/categories", &[("search", "Kantor")]).unwrap().data[0].clone();
    assert!(used.item_count > 0);
    assert_eq!(admin.delete_record("/categories", used.id).unwrap_err().code(), Some(&ErrorCode::Conflict), "a category that items use cannot be deleted");
    admin.save_record("/subcategories", None, &group("Ruang Uji", "ruj")).unwrap();
    let ruj = rows("/subcategories")[0].id;
    admin.delete_record("/subcategories", ruj).unwrap();

    let supplier = |name: &str, email: &str| SupplierInput { name: name.into(), contact_person: "Budi".into(), phone: "0812".into(), email: email.into(), address: "".into(), notes: "".into(), status: "Active".into() };
    admin.save_record("/suppliers", None, &supplier("Toko Ruang", "toko@rust.test")).unwrap();
    let toko = admin.get::<Vec<SupplierRow>>("/suppliers", &[("search", "Ruang")]).unwrap().data;
    assert_eq!((toko.len(), toko[0].contact_person.as_str(), toko[0].item_count), (1, "Budi", 0));
    let bad_email = admin.save_record("/suppliers", Some(toko[0].id), &supplier("Toko Ruang", "bukan-email")).unwrap_err();
    assert!(bad_email.fields().contains_key("email"), "{:?}", bad_email.fields());
    admin.set_record_active("/suppliers", toko[0].id, false).unwrap();
    admin.delete_record("/suppliers", toko[0].id).unwrap();
    let rust_supplier = admin.get::<Vec<SupplierRow>>("/suppliers", &[("search", "Toko Rust")]).unwrap().data;
    assert_eq!(admin.delete_record("/suppliers", rust_supplier[0].id).unwrap_err().code(), Some(&ErrorCode::Conflict), "a supplier that items use cannot be deleted");
    assert_eq!(staff.save_record("/suppliers", None, &supplier("Nope", "")).unwrap_err().code(), Some(&ErrorCode::Forbidden));
    assert_eq!(staff.get::<Vec<GroupRow>>("/suppliers", &[]).unwrap_err().code(), Some(&ErrorCode::Forbidden), "Staff cannot list suppliers");

    // Stock transactions through the typed calls: incoming, outgoing, the refusal of an outgoing request over the stock,
    // an adjustment, the list filters and the void with its reason. Staff may not use any of it.
    let today = ezi_core::format::today();
    let lines = |q: i64, p: Option<i64>| vec![StockLineInput { item_id: id, quantity: q, unit_price: p, ..Default::default() }];
    let mv = |lines: Vec<StockLineInput>, supplier: Option<i64>, destination: Option<&str>| StockMoveInput {
        date: today.clone(), supplier_id: supplier, destination: destination.map(String::from), lines, notes: "uji".into(), client_request_id: forms::new_request_id(),
    };
    let stock_before = admin.item(id).unwrap().current_stock.unwrap();
    let incoming = admin.stock_move("in", &mv(lines(5, Some(2000)), sup["id"].as_i64(), None)).unwrap();
    assert_eq!((incoming.kind.as_str(), incoming.status.as_str(), incoming.total, incoming.lines[0].balance_after), ("IN", "Posted", 10_000, stock_before + 5));
    assert!(incoming.can_void());
    let same_request = mv(lines(1, Some(1)), sup["id"].as_i64(), None);
    let first = admin.stock_move("in", &same_request).unwrap();
    let repeat = admin.stock_move("in", &same_request).unwrap();
    assert_eq!(first.id, repeat.id, "the same clientRequestId never posts twice");
    let outgoing = admin.stock_move("out", &mv(lines(2, None), None, Some("Ruang A"))).unwrap();
    assert_eq!((outgoing.kind.as_str(), outgoing.party.as_str(), outgoing.lines[0].quantity_change), ("OUT", "Ruang A", -2));
    let too_many = admin.stock_move("out", &mv(lines(1_000_000, None), None, Some("Ruang A"))).unwrap_err();
    assert_eq!(too_many.code(), Some(&ErrorCode::InsufficientStock), "{too_many:?}");
    assert!(too_many.fields().contains_key("lines.0.quantity"), "the message lands on the quantity of the line: {:?}", too_many.fields());
    let now = admin.item(id).unwrap().current_stock.unwrap();
    assert_eq!(now, stock_before + 5 + 1 - 2, "the refused request changed nothing");
    let adjust = admin.stock_adjust(&AdjustmentInput { date: today.clone(), item_id: id, physical: now + 4, reason: "Opname".into(), client_request_id: forms::new_request_id() }).unwrap();
    assert_eq!((adjust.kind.as_str(), adjust.lines[0].quantity_change, adjust.reason.as_str()), ("ADJUSTMENT", 4, "Opname"));
    let bad_adjust = admin.stock_adjust(&AdjustmentInput { date: today.clone(), item_id: id, physical: now + 4, reason: "Lagi".into(), client_request_id: forms::new_request_id() }).unwrap_err();
    assert!(matches!(bad_adjust.code(), Some(ErrorCode::Validation | ErrorCode::Conflict)), "an adjustment that changes nothing is refused: {bad_adjust:?}");
    let listed = admin.stock_transactions(&[("type", "OUT"), ("search", "Proyektor"), ("pageSize", "8")]).unwrap();
    assert!(listed.data.iter().all(|t| t.kind == "OUT") && listed.data.iter().any(|t| t.id == outgoing.id), "type and search filters");
    assert!(listed.meta.is_some());
    assert_eq!(admin.stock_transaction(outgoing.id).unwrap().number, outgoing.number);
    assert_eq!(admin.stock_transaction(9_999_999).unwrap_err().code(), Some(&ErrorCode::NotFound));
    let voided = admin.void_stock(outgoing.id, "Salah catat").unwrap();
    assert_eq!((voided.id, voided.status.as_str(), voided.can_void()), (outgoing.id, "Voided", false), "the answer is the original, now voided");
    let reversal_number = voided.voided_by_number.clone().expect("the original names its reversal");
    let reversal = admin.stock_transaction(voided.voided_by_id.unwrap()).unwrap();
    assert_eq!((reversal.kind.as_str(), reversal.number.as_str(), reversal.reversal_of_number.as_deref()), ("REVERSAL", reversal_number.as_str(), Some(outgoing.number.as_str())));
    assert_eq!(admin.stock_transaction(outgoing.id).unwrap().status, "Voided");
    assert_eq!(admin.void_stock(outgoing.id, "Lagi").unwrap_err().code(), Some(&ErrorCode::BusinessRule), "a voided transaction cannot be voided again");
    assert_eq!(staff.stock_transactions(&[]).unwrap_err().code(), Some(&ErrorCode::Forbidden));
    assert_eq!(staff.stock_move("out", &mv(lines(1, None), None, Some("x"))).unwrap_err().code(), Some(&ErrorCode::Forbidden));

    // Loans through the typed calls: Staff request for themselves, the Admin approves, issues and takes the return in full.
    // The server's rules come back as its messages: over the available stock is refused, an Admin may approve their own request (rule of 2026-12-04).
    let staff_id = staff.me().unwrap().id;
    let admin_id = me.id;
    let loan_lines = |q: i64| vec![StockLineInput { item_id: id, quantity: q, unit_price: None, ..Default::default() }];
    let input = |borrower: i64, q: i64, submit: bool, request: Option<&str>| LoanInput {
        borrower_id: borrower, lines: loan_lines(q), loan_date: today.clone(), expected_return_date: ezi_core::format::days_from_today(3), purpose: "Rapat".into(), notes: "".into(), submit,
        client_request_id: request.map(String::from),
    };
    let draft = staff.save_loan(None, &input(staff_id, 1, false, Some(&forms::new_request_id()))).unwrap();
    assert_eq!((draft.status, draft.borrower_name.as_str(), draft.lines[0].quantity), (LoanStatus::Draft, "Staf Rust", 1));
    assert!(draft.can("edit") && !draft.can("approve"), "{:?}", draft.allowed_actions);
    assert!(draft.lines[0].current_stock.is_none(), "Staff get no stock numbers on a loan");
    let edited = staff.save_loan(Some(draft.id), &LoanInput { purpose: "Rapat besar".into(), ..input(staff_id, 2, false, None) }).unwrap();
    assert_eq!((edited.purpose.as_str(), edited.lines[0].quantity), ("Rapat besar", 2));
    let same = forms::new_request_id();
    let a = staff.save_loan(None, &input(staff_id, 1, false, Some(&same))).unwrap();
    assert_eq!(staff.save_loan(None, &input(staff_id, 1, false, Some(&same))).unwrap().id, a.id, "the same request id never creates two loans");
    staff.loan_action(a.id, "cancel").unwrap();
    assert_eq!(staff.loan(a.id).unwrap().status, LoanStatus::Cancelled);
    let for_other = staff.save_loan(None, &input(admin_id, 1, false, None)).unwrap_err();
    assert_eq!(for_other.code(), Some(&ErrorCode::Forbidden), "Staff can only borrow for themselves: {for_other:?}");
    let submitted = staff.loan_action(edited.id, "submit").unwrap();
    assert_eq!(submitted.status, LoanStatus::PendingApproval);
    assert_eq!(staff.loan_action(edited.id, "approve").unwrap_err().code(), Some(&ErrorCode::Forbidden));
    let theirs = admin.loan(edited.id).unwrap();
    assert!(theirs.can("approve") && theirs.can("reject") && theirs.lines[0].current_stock.is_some(), "Admin see the stock on a loan: {:?}", theirs.allowed_actions);
    let seen_by_staff = staff.loans(&[]).unwrap();
    assert!(seen_by_staff.data.iter().all(|l| l.borrower_id == staff_id), "Staff see only their own loans");
    let too_much = admin.save_loan(None, &input(admin_id, 1_000_000, true, None)).unwrap_err();
    assert!(matches!(too_much.code(), Some(ErrorCode::InsufficientStock | ErrorCode::BusinessRule | ErrorCode::Conflict)), "over the available stock is refused: {too_much:?}");
    let own = admin.save_loan(None, &input(admin_id, 1, true, None)).unwrap();
    assert_eq!(admin.loan_action(own.id, "approve").unwrap().status, LoanStatus::Approved, "an Admin may approve their own loan");
    admin.loan_action(own.id, "cancel").unwrap();
    let rejected_source = staff.save_loan(None, &input(staff_id, 1, true, None)).unwrap();
    let rejected = admin.reject_loan(rejected_source.id, "Tidak ada keperluan").unwrap();
    assert_eq!((rejected.status, rejected.reject_reason.as_str()), (LoanStatus::Rejected, "Tidak ada keperluan"));
    let approved = admin.loan_action(edited.id, "approve").unwrap();
    assert_eq!(approved.status, LoanStatus::Approved);
    assert!(admin.item(id).unwrap().reserved.unwrap() >= 2, "approving reserves the quantity");
    let borrowed = admin.loan_action(edited.id, "issue").unwrap();
    assert_eq!(borrowed.status, LoanStatus::Borrowed);
    let counts_for = |chip: &str| admin.loans(&[("status", chip), ("pageSize", "500")]).unwrap().data.len();
    assert!(counts_for("Borrowed") >= 1 && counts_for("closed") >= 2, "the status filters the web page uses");
    assert_eq!(admin.loans(&[("borrowerId", &staff_id.to_string())]).unwrap().data.iter().filter(|l| l.borrower_id != staff_id).count(), 0);
    let all_good = |l: &ezi_core::models::Loan| l.lines.iter().map(|x| ezi_core::models::ReturnLineInput { line_id: x.id, good: x.outstanding, damaged: 0, lost: 0, assets: None }).collect::<Vec<_>>();
    let early = admin.return_loan(edited.id, &ReturnInput { return_date: "2000-01-01".into(), notes: "".into(), lines: all_good(&borrowed), client_request_id: ezi_core::forms::new_request_id() }).unwrap_err();
    assert!(matches!(early.code(), Some(ErrorCode::Validation | ErrorCode::BusinessRule)), "a return before the loan date is refused: {early:?}");
    let returned = admin.return_loan(edited.id, &ReturnInput { return_date: today.clone(), notes: "Lengkap".into(), lines: all_good(&borrowed), client_request_id: ezi_core::forms::new_request_id() }).unwrap();
    assert_eq!((returned.status, returned.return_notes.as_str(), returned.received_by_name.as_str()), (LoanStatus::Completed, "Lengkap", "Admin Rust"));
    assert!(admin.loan(edited.id).unwrap().allowed_actions.iter().all(|a| a != "return"), "a loan is returned only once");
    assert_eq!(staff.loan(9_999_999).unwrap_err().code(), Some(&ErrorCode::NotFound));

    // Purchase requests: a request with an existing item and a new item, approved by an Admin, received once and in full.
    // Receiving a new-item line makes the server create the item with its code; the client sends no code.
    let existing_line = PurchaseLineInput { item_id: Some(id), quantity: 3, new_item: None };
    let new_line = PurchaseLineInput { item_id: None, quantity: 4, new_item: Some(NewItemInput { name: "Spidol Uji".into(), category_id: cat["id"].as_i64().unwrap(), subcategory_id: sub["id"].as_i64().unwrap(), unit: "box".into() }) };
    let purchase_input = |lines: Vec<PurchaseLineInput>, requester: i64, submit: bool, request: Option<&str>| PurchaseInput {
        requester_id: requester, lines, needed_by: ezi_core::format::days_from_today(7), reason: "Habis".into(), notes: "".into(), submit, client_request_id: request.map(String::from),
    };
    let draft = staff.save_purchase(None, &purchase_input(vec![existing_line.clone(), new_line.clone()], staff_id, false, Some(&forms::new_request_id()))).unwrap();
    assert_eq!((draft.status, draft.lines.len(), draft.lines[1].new_item.as_ref().map(|n| n.name.as_str())), (PurchaseStatus::Draft, 2, Some("Spidol Uji")));
    assert!(draft.can("edit") && draft.lines[0].last_purchase_price.is_none(), "Staff get no price on a request: {:?}", draft.lines[0]);
    let same = forms::new_request_id();
    let a = staff.save_purchase(None, &purchase_input(vec![existing_line.clone()], staff_id, false, Some(&same))).unwrap();
    assert_eq!(staff.save_purchase(None, &purchase_input(vec![existing_line.clone()], staff_id, false, Some(&same))).unwrap().id, a.id, "the same request id never creates two requests");
    assert_eq!(staff.purchase_action(a.id, "cancel").unwrap().status, PurchaseStatus::Cancelled);
    assert_eq!(staff.save_purchase(None, &purchase_input(vec![existing_line.clone()], admin_id, false, None)).unwrap_err().code(), Some(&ErrorCode::Forbidden), "Staff request only for themselves");
    let submitted = staff.save_purchase(Some(draft.id), &PurchaseInput { reason: "Habis lagi".into(), ..purchase_input(vec![existing_line.clone(), new_line.clone()], staff_id, true, None) }).unwrap();
    assert_eq!((submitted.status, submitted.reason.as_str()), (PurchaseStatus::PendingApproval, "Habis lagi"));
    assert_eq!(staff.purchase_action(draft.id, "approve").unwrap_err().code(), Some(&ErrorCode::Forbidden));
    let seen = admin.purchase(draft.id).unwrap();
    assert!(seen.can("approve") && seen.can("reject") && seen.lines[0].current_stock.is_some(), "Admin see stock on a request: {:?}", seen.allowed_actions);
    assert!(staff.purchases(&[]).unwrap().data.iter().all(|p| p.requester_id == staff_id), "Staff see only their own requests");
    let own = admin.save_purchase(None, &purchase_input(vec![existing_line.clone()], admin_id, true, None)).unwrap();
    assert_eq!(admin.purchase_action(own.id, "approve").unwrap().status, PurchaseStatus::Approved, "an Admin may approve their own request");
    admin.purchase_action(own.id, "cancel").unwrap();
    let to_reject = staff.save_purchase(None, &purchase_input(vec![existing_line.clone()], staff_id, true, None)).unwrap();
    let rejected = admin.reject_purchase(to_reject.id, "Tidak perlu").unwrap();
    assert_eq!((rejected.status, rejected.reject_reason.as_str()), (PurchaseStatus::Rejected, "Tidak perlu"));
    let pending_before = admin.purchases(&[("status", "Rejected,Cancelled"), ("pageSize", "1")]).unwrap().meta.unwrap().total;
    assert!(pending_before >= 3, "the closed tab is a comma list of two statuses: {pending_before}");
    assert_eq!(admin.purchase_action(draft.id, "approve").unwrap().status, PurchaseStatus::Approved);
    let items_before = admin.items(&[("pageSize", "1")]).unwrap().meta.unwrap().total;
    let receive_input = |date: &str, supplier: i64, price_a: &str, min: &str| forms::receive(Lang::En, date, Some(supplier), &[ReceiveLineFields { is_new: false, unit_price: price_a, minimum_stock: "", ..Default::default() }, ReceiveLineFields { is_new: true, unit_price: "2500", minimum_stock: min, ..Default::default() }], "datang").unwrap();
    let supplier_id = sup["id"].as_i64().unwrap();
    let stock_before = admin.item(id).unwrap().current_stock.unwrap();
    let received = admin.receive_purchase(draft.id, &receive_input(&today, supplier_id, "1800", "2")).unwrap();
    assert_eq!((received.status, received.received_by_name.as_str()), (PurchaseStatus::Received, "Admin Rust"));
    assert!(received.transaction_number.as_deref().is_some_and(|n| n.starts_with("IN-")), "receiving posts an incoming stock: {:?}", received.transaction_number);
    assert_eq!(admin.items(&[("pageSize", "1")]).unwrap().meta.unwrap().total, items_before + 1, "the new item was created by the server");
    let created = admin.items(&[("search", "Spidol Uji")]).unwrap().data;
    assert_eq!((created.len(), created[0].current_stock, created[0].minimum_stock), (1, Some(4), Some(2)));
    assert!(created[0].code.as_deref().is_some_and(|c| c.starts_with("KTR-ELK-")), "the server made the code: {:?}", created[0].code);
    assert_eq!(admin.item(id).unwrap().current_stock.unwrap(), stock_before + 3, "the existing line added its quantity");
    assert_eq!(admin.receive_purchase(draft.id, &receive_input(&today, supplier_id, "1800", "2")).unwrap_err().code(), Some(&ErrorCode::BusinessRule), "a request is received once");
    assert!(admin.purchase(draft.id).unwrap().allowed_actions.iter().all(|a| a != "receive"));
    assert_eq!(staff.purchase(9_999_999).unwrap_err().code(), Some(&ErrorCode::NotFound));

    // Receipts on a request: add (the server reads the type), list, download under the server's name, remove. Admin only.
    let record = format!("/purchase-requests/{}", draft.id);
    let pdf = b"%PDF-1.4 uji".to_vec();
    let added = admin.add_attachment(&record, pdf.clone()).unwrap();
    assert_eq!((added.kind.as_str(), added.size), ("pdf", pdf.len() as i64));
    assert_eq!(admin.purchase(draft.id).unwrap().attachments, vec![added.clone()]);
    let got = admin.get_file(&format!("/attachments/{}", added.id), &[]).unwrap();
    assert!(got.bytes == pdf && ezi_core::files::openable(std::path::Path::new(&got.file_name)), "{}", got.file_name);
    assert_eq!(admin.add_attachment(&record, b"not a receipt".to_vec()).unwrap_err().code(), Some(&ErrorCode::Validation));
    assert_eq!(staff.add_attachment(&record, pdf.clone()).unwrap_err().code(), Some(&ErrorCode::Forbidden));
    assert!(staff.purchase(draft.id).unwrap().attachments.is_empty(), "Staff never see receipts");
    admin.delete::<()>(&format!("/attachments/{}", added.id)).unwrap();
    assert!(admin.purchase(draft.id).unwrap().attachments.is_empty());

    // Drafts from low stock: an item below its minimum shows with 2 x minimum - stock, one draft per supplier, and the same
    // request id returns the same drafts. Trends count outgoing stock only. Staff may use neither.
    let low = admin.create_item(&ItemInput { name: "Map Uji".into(), category_id: cat["id"].as_i64().unwrap(), subcategory_id: sub["id"].as_i64().unwrap(), unit: "pcs".into(), opening_stock: 1, minimum_stock: 5, last_purchase_price: 100, supplier_id: Some(supplier_id), location: "Gudang".into(), status: "Active".into(), notes: "".into() }).unwrap();
    let groups = admin.reorder_preview().unwrap();
    let group = groups.iter().find(|g| g.supplier_id == Some(supplier_id)).unwrap();
    assert_eq!(group.lines.iter().find(|l| l.item_id == low.id).map(|l| l.quantity), Some(9), "{groups:?}");
    let quantities: Vec<(i64, String)> = groups.iter().flat_map(|g| &g.lines).map(|l| (l.item_id, l.quantity.to_string())).collect();
    let reorder_input = forms::reorder(Lang::En, Some(staff_id), &today, "Stok menipis", &quantities, &forms::new_request_id()).unwrap();
    assert_eq!(admin.create_reorder(&reorder_input).unwrap(), groups.len());
    assert_eq!(admin.create_reorder(&reorder_input).unwrap(), groups.len(), "the same request id returns the same drafts");
    let drafts = admin.purchases(&[("status", "Draft"), ("pageSize", "100")]).unwrap().data;
    let mine = drafts.iter().find(|p| p.supplier_id == Some(supplier_id)).expect("a draft with the suggested supplier");
    assert_eq!(mine.supplier_name, "Toko Rust");
    assert!(admin.reorder_preview().unwrap().iter().all(|g| g.lines.iter().all(|l| l.item_id != low.id)), "an item on an open request is not suggested again");
    admin.stock_move("out", &StockMoveInput { date: today.clone(), supplier_id: None, destination: Some("Rapat".into()), lines: vec![StockLineInput { item_id: low.id, quantity: 1, unit_price: None, ..Default::default() }], notes: "".into(), client_request_id: forms::new_request_id() }).unwrap();
    let trends = admin.trends(Some(low.id)).unwrap();
    assert!(trends.top.iter().any(|r| r.item_id == low.id && r.transactions == 1), "{:?}", trends.top);
    let one = trends.item.unwrap();
    assert_eq!((one.monthly.len(), one.monthly[11].quantity, one.out_last_90, one.current_stock, one.days_left), (12, 1, 1, 0, Some(0)));
    assert!(admin.trends(None).unwrap().item.is_none());
    assert_eq!(staff.reorder_preview().unwrap_err().code(), Some(&ErrorCode::Forbidden));
    assert_eq!(staff.trends(None).unwrap_err().code(), Some(&ErrorCode::Forbidden));

    // Expenses and reports: the numbers the server adds up, the report filters, and the Excel file of a report.
    let month = ezi_core::format::month_key(&today).to_string();
    let range = ezi_core::format::first_day_months_back(0);
    let summary = admin.expense_summary(&range, &today).unwrap();
    assert!(summary.count >= 2 && summary.total > 0, "the receipts above are expenses: {summary:?}");
    assert_eq!(summary.months.len(), 1, "one month in range");
    assert_eq!((summary.months[0].month.as_str(), summary.months[0].count, summary.months[0].value), (month.as_str(), summary.count, summary.total), "the month row equals the total");
    assert_eq!(admin.expense_summary("2000-01-01", "2000-01-31").unwrap().count, 0);
    let too_long = admin.expense_summary("2020-01-01", &today).unwrap_err();
    assert!(matches!(too_long.code(), Some(ErrorCode::Validation | ErrorCode::BusinessRule)), "{too_long:?}");
    assert_eq!(forms::expense_range_error(Lang::En, "2020-01-01", &today).is_some(), true, "the form refuses the same range before asking");
    let stock_report = admin.report_stock(&[("pageSize", "100"), ("sort", "code:asc")]).unwrap();
    let all_items = admin.items(&[("pageSize", "100"), ("status", "Active")]).unwrap().data.len();
    assert!(stock_report.data.len() >= all_items.min(1) && stock_report.meta.as_ref().is_some_and(|m| m.total as usize == stock_report.data.len()), "the stock report lists the items with their stock");
    assert!(stock_report.data.iter().all(|i| i.code.is_some() && i.current_stock.is_some()), "Admin shape: code and stock present");
    let low_only = admin.report_stock(&[("stockStatus", "Out"), ("pageSize", "100")]).unwrap().data;
    assert!(low_only.iter().all(|i| i.stock_status == StockStatus::Out), "the stock status filter");
    let movements = admin.report_movements(&[("type", "IN"), ("from", &range), ("to", &today), ("pageSize", "100")]).unwrap().data;
    assert!(!movements.is_empty() && movements.iter().all(|m| m.kind == "IN" && m.quantity_change > 0), "movement filters: type and dates");
    let loan_rows = admin.report_loans(&[("status", "Completed"), ("pageSize", "100")]).unwrap().data;
    assert!(!loan_rows.is_empty() && loan_rows.iter().all(|l| l.status == LoanStatus::Completed && l.returned_at.is_some()), "the loans report, completed loans have a return date");
    for report in ["stock", "movements", "loans"] {
        let file = admin.export_report(report, &[("sort", if report == "stock" { "code:asc" } else { "date:desc" })]).unwrap();
        assert!(file.file_name.ends_with(".xlsx") && file.bytes.starts_with(b"PK"), "{report}: {}", file.file_name);
    }
    assert_eq!(staff.expense_summary(&range, &today).unwrap_err().code(), Some(&ErrorCode::Forbidden));
    assert_eq!(staff.report_stock(&[]).unwrap_err().code(), Some(&ErrorCode::Forbidden));
    assert_eq!(staff.export_report("loans", &[]).unwrap_err().code(), Some(&ErrorCode::Forbidden));

    // Users: create (a temporary password comes back once), edit, reset, deactivate and activate, with the server's rules;
    // the activity log and its filters; a backup made, listed and downloaded; one's own password changed on My Profile.
    let new_user = |name: &str, email: &str, role: &str| forms::user(Lang::En, name, email, role).unwrap();
    let temp = admin.save_user(None, &new_user("Budi Uji", "budi@rust.test", "Staff")).unwrap().expect("a new user gets a temporary password");
    assert!(temp.len() >= 8, "{temp}");
    let people = admin.users(&[("search", "Budi"), ("pageSize", "10")]).unwrap().data;
    assert_eq!((people.len(), people[0].role.as_str(), people[0].status.as_str(), people[0].must_change_password), (1, "Staff", "Active", true));
    let budi = people[0].id;
    let dup = admin.save_user(None, &new_user("Budi Dua", "budi@rust.test", "Staff")).unwrap_err();
    assert!(matches!(dup.code(), Some(ErrorCode::Conflict | ErrorCode::Validation)), "a repeated email is refused: {dup:?}");
    assert!(dup.fields().contains_key("email") || !dup.to_string().is_empty());
    let last_admin = admin.set_user_active(admin_id, false).unwrap_err();
    assert_eq!(last_admin.code(), Some(&ErrorCode::BusinessRule), "the last active Admin cannot be deactivated: {last_admin:?}");
    let demote = admin.save_user(Some(admin_id), &new_user("Admin Rust", "admin@rust.test", "Staff")).unwrap_err();
    assert_eq!(demote.code(), Some(&ErrorCode::BusinessRule), "nor made Staff: {demote:?}");
    assert_eq!(admin.save_user(Some(budi), &new_user("Budi Ubah", "budi@rust.test", "Admin")).unwrap(), None, "an edit gives no password");
    assert_eq!(admin.users(&[("role", "Admin"), ("search", "Budi")]).unwrap().data.len(), 1, "the role filter and the edit");
    let reset = admin.reset_password(budi).unwrap();
    assert!(reset.len() >= 8 && reset != temp, "a reset makes a new temporary password");
    admin.set_user_active(budi, false).unwrap();
    assert_eq!(admin.users(&[("status", "Inactive"), ("search", "Budi")]).unwrap().data.len(), 1);
    admin.set_user_active(budi, true).unwrap();
    assert_eq!(admin.users(&[("status", "Active"), ("search", "Budi")]).unwrap().data.len(), 1);
    assert_eq!(staff.users(&[]).unwrap_err().code(), Some(&ErrorCode::Forbidden));
    assert_eq!(staff.save_user(None, &new_user("X", "x@rust.test", "Admin")).unwrap_err().code(), Some(&ErrorCode::Forbidden));

    let modules = admin.activity_modules().unwrap();
    assert!(!modules.is_empty(), "the modules for the filter");
    let log = admin.activity(&[("pageSize", "100"), ("sort", "time:desc")]).unwrap();
    assert!(!log.data.is_empty() && log.meta.as_ref().is_some_and(|m| m.total > 0), "the log has entries for everything above");
    let one_module = admin.activity(&[("module", &modules[0]), ("pageSize", "100")]).unwrap().data;
    assert!(!one_module.is_empty() && one_module.iter().all(|a| a.module == modules[0]), "the module filter");
    let by_user = admin.activity(&[("userId", &admin_id.to_string()), ("pageSize", "100")]).unwrap().data;
    assert!(!by_user.is_empty() && by_user.iter().all(|a| a.user_name.as_deref() == Some("Admin Rust")), "the user filter");
    assert!(admin.activity(&[("from", "2000-01-01"), ("to", "2000-01-02")]).unwrap().data.is_empty(), "the date filter");
    assert_eq!(staff.activity(&[]).unwrap_err().code(), Some(&ErrorCode::Forbidden));

    let backup = admin.create_backup().unwrap();
    assert!(backup.file_name.ends_with(".sql") || backup.file_name.contains("backup"), "{}", backup.file_name);
    assert_eq!(backup.kind, "Manual");
    let listed = admin.backups(&[("pageSize", "1"), ("sort", "created:desc")]).unwrap();
    assert_eq!((listed.data[0].id, listed.meta.is_some()), (backup.id, true), "the newest backup is the one just made");
    let file = admin.download_backup(backup.id).unwrap();
    assert!(!file.bytes.is_empty() && file.file_name == backup.file_name, "the backup file downloads under its name");
    assert_eq!(staff.create_backup().unwrap_err().code(), Some(&ErrorCode::Forbidden));
    assert_eq!(staff.download_backup(backup.id).unwrap_err().code(), Some(&ErrorCode::Forbidden));

    let me_now = staff.me().unwrap();
    assert_eq!((me_now.name.as_str(), me_now.email.as_str(), me_now.last_login_at.is_some()), ("Staf Rust", "staf@rust.test", true), "My Profile reads the account");
    let wrong = staff.change_password(Some(&Password::new("not-the-password")), &Password::new("staf-pass-2")).unwrap_err();
    assert!(wrong.fields().contains_key("current") || !wrong.to_string().is_empty(), "a wrong current password is refused: {wrong:?}");
    staff.change_password(Some(&Password::new("staf-pass-1")), &Password::new("staf-pass-2")).unwrap();
    let again = Client::new(&url).unwrap();
    assert!(again.login("staf@rust.test", &Password::new("staf-pass-1")).is_err(), "the old password no longer works");
    assert!(again.login("staf@rust.test", &Password::new("staf-pass-2")).is_ok(), "the new one does");

    // Serialized assets (requirement 6.4): tracking, units, stock in and out, a loan by unit and a receipt with serials.
    let cam: Value = admin.post("/items", &json!({ "name": "Kamera Rust", "categoryId": cat["id"], "subcategoryId": sub["id"], "unit": "pcs", "openingStock": 2, "minimumStock": 0, "lastPurchasePrice": 500, "supplierId": sup["id"] })).unwrap().data;
    let cam = cam["id"].as_i64().unwrap();
    admin.serialize_item(cam, &["SN-1".into(), "SN-2".into()]).unwrap();
    assert!(admin.item(cam).unwrap().serialized);
    assert_eq!(staff.assets(cam, false).unwrap_err().code(), Some(&ErrorCode::Forbidden));
    admin.add_assets(cam, &["SN-3".into()], "Beli", Some(&ezi_core::format::days_from_today(10))).unwrap();
    let units = admin.assets(cam, false).unwrap();
    assert_eq!((units.len(), units[2].warranty.as_deref(), units[2].status), (3, Some("soon"), AssetStatus::Available));
    admin.update_asset(units[0].id, "SN-1A", None, None, "gores").unwrap();
    admin.set_asset_status(units[2].id, AssetStatus::Damaged, "retak").unwrap();
    let typed = forms::LineFields { item_id: Some(cam), quantity: "2", unit_price: "500", serials: "SN-4\nSN-5\n", ..Default::default() };
    let received = admin.stock_move("in", &forms::stock_in(Lang::En, &today, sup["id"].as_i64(), &[typed], "", &forms::new_request_id()).unwrap()).unwrap();
    assert_eq!(admin.stock_transaction(received.id).unwrap().lines[0].serials, vec!["SN-4", "SN-5"]);
    let free = admin.assets(cam, true).unwrap();
    assert_eq!(free.len(), 4);
    let out = forms::LineFields { item_id: Some(cam), quantity: "1", asset_ids: &[free[3].id], ..Default::default() };
    admin.stock_move("out", &forms::stock_out(Lang::En, &today, "Gudang", &[out], "", &forms::new_request_id()).unwrap()).unwrap();
    assert!(admin.stock_adjust(&forms::adjustment(Lang::En, &today, Some(cam), "9", 3, "salah", &forms::new_request_id()).unwrap()).is_err(), "no adjustment of a serialized item");
    let count = admin.create_stock_count(&ezi_core::models::CountInput { name: "Seri".into(), scope: "items".into(), category_id: None, subcategory_id: None, location: None, item_ids: Some(vec![id]) }).unwrap();
    assert!(admin.add_count_items(count.head.id, &[cam]).is_err(), "serialized items are not counted");

    let wanted = vec![StockLineInput { item_id: cam, quantity: 2, ..Default::default() }];
    let loan = admin.save_loan(None, &LoanInput { borrower_id: staff_id, lines: wanted, loan_date: today.clone(), expected_return_date: ezi_core::format::days_from_today(3), purpose: "Foto".into(), notes: "".into(), submit: true, client_request_id: Some(forms::new_request_id()) }).unwrap();
    assert!(loan.lines[0].serialized && loan.lines[0].units.is_empty());
    admin.loan_action(loan.id, "approve").unwrap();
    assert!(admin.loan_action(loan.id, "issue").is_err(), "units must be chosen");
    let free = admin.assets(cam, true).unwrap();
    admin.issue_loan_units(loan.id, &[(loan.lines[0].id, vec![free[0].id, free[1].id])]).unwrap();
    let held = staff.loan(loan.id).unwrap();
    assert_eq!(held.lines[0].units.iter().map(|u| u.id).collect::<Vec<_>>(), vec![free[0].id, free[1].id]);
    assert_eq!(admin.assets(cam, false).unwrap().iter().filter(|u| u.loan_id == Some(loan.id) && u.holder_name == "Staf Rust").count(), 2);
    let back = forms::ReturnFields { line_id: held.lines[0].id, good: "", damaged: "", lost: "", units: Some(vec![(free[0].id, "good"), (free[1].id, "damaged")]) };
    let done = admin.return_loan(loan.id, &forms::loan_return(Lang::En, &today, "", &[back], &forms::new_request_id()).unwrap()).unwrap();
    assert_eq!((done.status, done.lines[0].good, done.lines[0].damaged, done.lines[0].units.len()), (LoanStatus::Completed, 1, 1, 0));

    let request = admin.save_purchase(None, &purchase_input(vec![PurchaseLineInput { item_id: Some(cam), quantity: 1, new_item: None }], admin_id, true, Some(&forms::new_request_id()))).unwrap();
    admin.purchase_action(request.id, "approve").unwrap();
    assert!(admin.purchase(request.id).unwrap().lines[0].serialized);
    let line = forms::ReceiveLineFields { unit_price: "700", serials: "SN-9", warranty_end: "2030-01-01", ..Default::default() };
    admin.receive_purchase(request.id, &forms::receive(Lang::En, &today, sup["id"].as_i64().unwrap().into(), &[line], "").unwrap()).unwrap();
    assert!(admin.assets(cam, true).unwrap().iter().any(|u| u.serial == "SN-9" && u.warranty_end.as_deref() == Some("2030-01-01")));
    assert!(admin.unserialize_item(cam).is_err(), "units have moved");

    // Logout ends the session on the server too.
    admin.logout().unwrap();
    assert!(!admin.has_session());
    assert!(admin.me().unwrap_err().is_unauthenticated());
}
