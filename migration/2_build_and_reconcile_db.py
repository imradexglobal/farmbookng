import json
import os
import sqlite3
from datetime import datetime

ROOT = os.path.dirname(os.path.abspath(__file__))
RAW_DIR = os.path.join(ROOT, "raw_json")
DB_PATH = os.path.join(ROOT, "autoxl_staging.db")
ACCESS_COUNTS_PATH = os.path.join(ROOT, "access_counts.json")
REPORT_PATH = os.path.join(ROOT, "reconciliation_report.md")

SCHEMA_SQL = """
PRAGMA foreign_keys = OFF;

DROP TABLE IF EXISTS tblListBreed;
CREATE TABLE tblListBreed (
    BreedID INTEGER PRIMARY KEY,
    BreedName TEXT UNIQUE,
    Description TEXT,
    Type TEXT
);

DROP TABLE IF EXISTS tblListBuildings;
CREATE TABLE tblListBuildings (
    BuildingID INTEGER PRIMARY KEY,
    BuildingName TEXT UNIQUE,
    BuildingCapacity INTEGER DEFAULT 0
);

DROP TABLE IF EXISTS tblListContract;
CREATE TABLE tblListContract (
    ContractTypeID INTEGER PRIMARY KEY,
    ContractTypeName TEXT NOT NULL UNIQUE,
    Description TEXT
);

DROP TABLE IF EXISTS tblListHatchery;
CREATE TABLE tblListHatchery (
    HatcheryID INTEGER PRIMARY KEY,
    HatcheryName TEXT UNIQUE,
    HatcheryLocation TEXT,
    hatcheryContact TEXT
);

DROP TABLE IF EXISTS tblListLocation;
CREATE TABLE tblListLocation (
    BuildingID INTEGER PRIMARY KEY,
    BuildingName TEXT UNIQUE
);

DROP TABLE IF EXISTS tblListPositions;
CREATE TABLE tblListPositions (
    PositionID INTEGER PRIMARY KEY,
    PositionName TEXT NOT NULL UNIQUE,
    Description TEXT
);

DROP TABLE IF EXISTS tblListProductCategory;
CREATE TABLE tblListProductCategory (
    ID INTEGER PRIMARY KEY,
    categoryName TEXT UNIQUE,
    Purpose TEXT,
    commonDrugsExamples TEXT,
    notesUsageTips TEXT
);

DROP TABLE IF EXISTS tblListStaffStatus;
CREATE TABLE tblListStaffStatus (
    StatusID INTEGER PRIMARY KEY,
    StatusName TEXT NOT NULL UNIQUE,
    Description TEXT
);

DROP TABLE IF EXISTS tblBatchRegistration;
CREATE TABLE tblBatchRegistration (
    registrationID INTEGER PRIMARY KEY,
    batchID TEXT NOT NULL UNIQUE,
    ReceivedDate TEXT,
    ageAtArrival INTEGER DEFAULT 0,
    arrivalWeight REAL DEFAULT 0,
    QuantityReceived INTEGER DEFAULT 0,
    breed TEXT,
    BirdType TEXT,
    Status INTEGER DEFAULT 0,
    farmID INTEGER,
    buildingName TEXT,
    hatchery TEXT
);

DROP TABLE IF EXISTS tblDailyRecords;
CREATE TABLE tblDailyRecords (
    DailyRecordID INTEGER PRIMARY KEY,
    BatchID TEXT NOT NULL,
    RecordDate TEXT NOT NULL,
    Reconciliation REAL DEFAULT 0,
    Mortality REAL DEFAULT 0,
    Culled REAL DEFAULT 0,
    Sold REAL DEFAULT 0,
    Lab REAL DEFAULT 0,
    WaterIntake_Liters REAL DEFAULT 0,
    Temperature_C REAL DEFAULT 0,
    Humidity REAL DEFAULT 0,
    BodyWeight_g REAL,
    DayLength_Min REAL DEFAULT 0,
    Notes TEXT,
    UNIQUE(BatchID, RecordDate)
);

DROP TABLE IF EXISTS tblEggProduction;
CREATE TABLE tblEggProduction (
    EggID INTEGER PRIMARY KEY,
    DailyRecordID INTEGER UNIQUE,
    cratesProduced INTEGER DEFAULT 0,
    piecesProduced INTEGER DEFAULT 0,
    crackedProduced INTEGER DEFAULT 0,
    eggWeight REAL
);

DROP TABLE IF EXISTS tblFeedUsage;
CREATE TABLE tblFeedUsage (
    FeedID INTEGER PRIMARY KEY,
    DailyRecordID INTEGER,
    ProductUniqueID TEXT,
    bagUsed REAL DEFAULT 0,
    kilogramsUsed REAL DEFAULT 0,
    UNIQUE(DailyRecordID, ProductUniqueID)
);

DROP TABLE IF EXISTS tblMedicationUsage;
CREATE TABLE tblMedicationUsage (
    MedicationID INTEGER PRIMARY KEY,
    DailyRecordID INTEGER,
    ProductUniqueID TEXT,
    Category TEXT,
    QtyUsed REAL DEFAULT 0,
    Unit TEXT
);

DROP TABLE IF EXISTS tblTargetProduction;
CREATE TABLE tblTargetProduction (
    ID INTEGER PRIMARY KEY,
    Week INTEGER DEFAULT 0,
    HDP REAL DEFAULT 0,
    CDP REAL DEFAULT 0,
    feedIntakeMin REAL DEFAULT 0,
    feedIntakeMax REAL DEFAULT 0,
    bodyWeightMin REAL DEFAULT 0,
    bodyWeightMax REAL DEFAULT 0,
    eggWeight REAL DEFAULT 0,
    FCCRegg REAL DEFAULT 0,
    FCRweight REAL DEFAULT 0,
    Mortaliy REAL DEFAULT 0
);

DROP TABLE IF EXISTS tblCustomerVendor;
CREATE TABLE tblCustomerVendor (
    CustomerID INTEGER PRIMARY KEY,
    CompanyName TEXT,
    ContactPerson TEXT,
    BusinessPhone TEXT,
    HomePhone TEXT,
    Address TEXT,
    City TEXT,
    Notes TEXT,
    OpeningBalance REAL DEFAULT 0
);

DROP TABLE IF EXISTS tblProducts;
CREATE TABLE tblProducts (
    ProductID INTEGER PRIMARY KEY,
    ProductName TEXT UNIQUE,
    Category TEXT,
    StandardCost REAL DEFAULT 0,
    ListPrice REAL DEFAULT 0,
    ReorderLevel INTEGER DEFAULT 0,
    TargetLevel INTEGER DEFAULT 0,
    Description TEXT
);

DROP TABLE IF EXISTS tblPurchase;
CREATE TABLE tblPurchase (
    PurchaseID INTEGER PRIMARY KEY,
    RecordDate TEXT,
    OrderType TEXT,
    customerID INTEGER,
    DeliveredBy TEXT,
    InvoiceID TEXT,
    Notes TEXT
);

DROP TABLE IF EXISTS tblPurchaseDetails;
CREATE TABLE tblPurchaseDetails (
    detailsID INTEGER PRIMARY KEY,
    PurchaseID INTEGER NOT NULL,
    ProductName TEXT,
    ProductUniqueID TEXT,
    Category TEXT,
    quantity REAL DEFAULT 0,
    UnitPrice REAL DEFAULT 0,
    Discount REAL DEFAULT 0,
    totalPrice REAL DEFAULT 0,
    UNIQUE(PurchaseID, ProductName)
);

DROP TABLE IF EXISTS tblPayments;
CREATE TABLE tblPayments (
    paymentID INTEGER PRIMARY KEY,
    customerID INTEGER,
    paymentDate TEXT,
    amountPaid REAL,
    paymentChannel TEXT,
    purchaseID INTEGER
);

DROP TABLE IF EXISTS tblStaffs;
CREATE TABLE tblStaffs (
    staffID INTEGER PRIMARY KEY,
    surname TEXT,
    firstName TEXT,
    otherName TEXT,
    gender TEXT,
    maritalStatus TEXT,
    phone TEXT,
    mobile TEXT,
    address TEXT,
    dateOfBirth TEXT,
    statusID INTEGER,
    passport TEXT
);

DROP TABLE IF EXISTS tblStaffsBank;
CREATE TABLE tblStaffsBank (
    staffID INTEGER PRIMARY KEY,
    bankName TEXT,
    accountNumber TEXT,
    accountName TEXT
);

DROP TABLE IF EXISTS tblStaffsContract;
CREATE TABLE tblStaffsContract (
    staffID INTEGER PRIMARY KEY,
    startDate TEXT,
    endDate TEXT,
    positionID INTEGER,
    contractTypeID INTEGER,
    salary REAL DEFAULT 0,
    Remark TEXT
);

DROP TABLE IF EXISTS tblStaffsGuarantor;
CREATE TABLE tblStaffsGuarantor (
    staffID INTEGER PRIMARY KEY,
    surname TEXT,
    firstName TEXT,
    otherName TEXT,
    phone TEXT,
    Relationship TEXT,
    address TEXT
);

DROP TABLE IF EXISTS tblStaffsNOK;
CREATE TABLE tblStaffsNOK (
    staffID INTEGER PRIMARY KEY,
    surname TEXT,
    firstName TEXT,
    otherName TEXT,
    phone TEXT,
    Relationship TEXT,
    address TEXT
);
"""

TABLE_COLUMNS = {
    "tblListBreed": ["BreedID", "BreedName", "Description", "Type"],
    "tblListBuildings": ["BuildingID", "BuildingName", "BuildingCapacity"],
    "tblListContract": ["ContractTypeID", "ContractTypeName", "Description"],
    "tblListHatchery": ["HatcheryID", "HatcheryName", "HatcheryLocation", "hatcheryContact"],
    "tblListLocation": ["BuildingID", "BuildingName"],
    "tblListPositions": ["PositionID", "PositionName", "Description"],
    "tblListProductCategory": ["ID", "categoryName", "Purpose", "commonDrugsExamples", "notesUsageTips"],
    "tblListStaffStatus": ["StatusID", "StatusName", "Description"],
    "tblBatchRegistration": ["registrationID", "batchID", "ReceivedDate", "ageAtArrival", "arrivalWeight", "QuantityReceived", "breed", "BirdType", "Status", "farmID", "buildingName", "hatchery"],
    "tblDailyRecords": ["DailyRecordID", "BatchID", "RecordDate", "Reconciliation", "Mortality", "Culled", "Sold", "Lab", "WaterIntake_Liters", "Temperature_C", "Humidity", "BodyWeight_g", "DayLength_Min", "Notes"],
    "tblEggProduction": ["EggID", "DailyRecordID", "cratesProduced", "piecesProduced", "crackedProduced", "eggWeight"],
    "tblFeedUsage": ["FeedID", "DailyRecordID", "ProductUniqueID", "bagUsed", "kilogramsUsed"],
    "tblMedicationUsage": ["MedicationID", "DailyRecordID", "ProductUniqueID", "Category", "QtyUsed", "Unit"],
    "tblTargetProduction": ["ID", "Week", "HDP", "CDP", "feedIntakeMin", "feedIntakeMax", "bodyWeightMin", "bodyWeightMax", "eggWeight", "FCCRegg", "FCRweight", "Mortaliy"],
    "tblCustomerVendor": ["CustomerID", "CompanyName", "ContactPerson", "BusinessPhone", "HomePhone", "Address", "City", "Notes", "OpeningBalance"],
    "tblProducts": ["ProductID", "ProductName", "Category", "StandardCost", "ListPrice", "ReorderLevel", "TargetLevel", "Description"],
    "tblPurchase": ["PurchaseID", "RecordDate", "OrderType", "customerID", "DeliveredBy", "InvoiceID", "Notes"],
    "tblPurchaseDetails": ["detailsID", "PurchaseID", "ProductName", "ProductUniqueID", "Category", "quantity", "UnitPrice", "Discount", "totalPrice"],
    "tblPayments": ["paymentID", "customerID", "paymentDate", "amountPaid", "paymentChannel", "purchaseID"],
    "tblStaffs": ["staffID", "surname", "firstName", "otherName", "gender", "maritalStatus", "phone", "mobile", "address", "dateOfBirth", "statusID", "passport"],
    "tblStaffsBank": ["staffID", "bankName", "accountNumber", "accountName"],
    "tblStaffsContract": ["staffID", "startDate", "endDate", "positionID", "contractTypeID", "salary", "Remark"],
    "tblStaffsGuarantor": ["staffID", "surname", "firstName", "otherName", "phone", "Relationship", "address"],
    "tblStaffsNOK": ["staffID", "surname", "firstName", "otherName", "phone", "Relationship", "address"],
}

def load_json(path):
    with open(path, "r", encoding="utf-8-sig") as f:
        return json.load(f)

def normalize_val(table, col, val):
    if val is None:
        return None
    if table == "tblBatchRegistration" and col == "Status":
        return 1 if bool(val) else 0
    if table == "tblPayments" and col in ("customerID", "purchaseID"):
        try:
            return int(round(float(val)))
        except (TypeError, ValueError):
            return None
    return val

def main():
    if os.path.exists(DB_PATH):
        os.remove(DB_PATH)
    conn = sqlite3.connect(DB_PATH)
    conn.executescript(SCHEMA_SQL)

    access_counts = load_json(ACCESS_COUNTS_PATH)
    sqlite_counts = {}

    for table, cols in TABLE_COLUMNS.items():
        rows = load_json(os.path.join(RAW_DIR, f"{table}.json"))
        placeholders = ",".join(["?"] * len(cols))
        col_list = ",".join([f'"{c}"' for c in cols])
        sql = f'INSERT INTO "{table}" ({col_list}) VALUES ({placeholders})'
        data = [tuple(normalize_val(table, c, r.get(c)) for c in cols) for r in rows]
        conn.executemany(sql, data)
        cnt = conn.execute(f'SELECT COUNT(*) FROM "{table}"').fetchone()[0]
        sqlite_counts[table] = cnt

    conn.commit()

    # Reconciliation checks
    cur = conn.cursor()
    batch_balances = cur.execute("""
        SELECT b.batchID, b.Status, b.QuantityReceived,
               COALESCE(SUM(d.Mortality),0) AS mort,
               COALESCE(SUM(d.Culled),0) AS cull,
               COALESCE(SUM(d.Sold),0) AS sold,
               COALESCE(SUM(d.Lab),0) AS lab,
               COALESCE(SUM(d.Reconciliation),0) AS recon,
               b.QuantityReceived - COALESCE(SUM(d.Mortality),0) - COALESCE(SUM(d.Culled),0)
                 - COALESCE(SUM(d.Sold),0) - COALESCE(SUM(d.Lab),0) + COALESCE(SUM(d.Reconciliation),0) AS closing
        FROM tblBatchRegistration b
        LEFT JOIN tblDailyRecords d ON b.batchID = d.BatchID
        GROUP BY b.batchID, b.Status, b.QuantityReceived
        ORDER BY b.registrationID
    """).fetchall()

    cust_balances = cur.execute("""
        SELECT c.CustomerID, c.CompanyName, c.OpeningBalance,
               COALESCE(p.TotalPurchased, 0) AS purchased,
               COALESCE(pay.TotalPaid, 0) AS paid,
               c.OpeningBalance + COALESCE(pay.TotalPaid, 0) - COALESCE(p.TotalPurchased, 0) AS balance
        FROM tblCustomerVendor c
        LEFT JOIN (
            SELECT p.customerID, SUM(d.totalPrice) AS TotalPurchased
            FROM tblPurchase p
            JOIN tblPurchaseDetails d ON p.PurchaseID = d.PurchaseID
            GROUP BY p.customerID
        ) p ON c.CustomerID = p.customerID
        LEFT JOIN (
            SELECT customerID, SUM(amountPaid) AS TotalPaid
            FROM tblPayments
            GROUP BY customerID
        ) pay ON c.CustomerID = pay.customerID
        ORDER BY c.CustomerID
    """).fetchall()

    # Write reconciliation report
    lines = [
        "# SQLite Staging & Access Reconciliation Report",
        f"Generated: {datetime.now().isoformat(timespec='seconds')}",
        f"Staging DB: `migration/autoxl_staging.db`",
        "",
        "## 1. Table Record Count Reconciliation",
        "| Table | Access Count | SQLite Count | Status |",
        "|---|---:|---:|---|",
    ]
    all_match = True
    for t in TABLE_COLUMNS:
        ac = access_counts.get(t, -1)
        sc = sqlite_counts.get(t, -1)
        ok = "MATCH" if ac == sc else "MISMATCH"
        if ac != sc:
            all_match = False
        lines.append(f"| `{t}` | {ac} | {sc} | {ok} |")

    lines += [
        "",
        f"**Overall Count Check:** {'ALL 24 TABLES MATCH 100%' if all_match else 'DISCREPANCY DETECTED'}",
        "",
        "## 2. Flock Closing Balance Verification",
        "| BatchID | Active | Received | Mortality | Culled | Sold | Lab | Recon | Closing Balance |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for b in batch_balances:
        lines.append(f"| `{b[0]}` | {'Yes' if b[1] else 'No'} | {b[2]} | {int(b[3])} | {int(b[4])} | {int(b[5])} | {int(b[6])} | {int(b[7])} | **{int(b[8])}** |")

    lines += [
        "",
        "## 3. Customer / Vendor Ledger Reconciliation",
        "| ID | CompanyName | Opening | Total Purchased | Total Paid | Net Balance (₦) |",
        "|---:|---|---:|---:|---:|---:|",
    ]
    for c in cust_balances:
        lines.append(f"| {c[0]} | {c[1]} | {c[2]:,.2f} | {c[3]:,.2f} | {c[4]:,.2f} | **{c[5]:,.2f}** |")

    with open(REPORT_PATH, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))

    conn.close()
    print(f"SQLITE_BUILD_COMPLETE | all_match={all_match}")

if __name__ == "__main__":
    main()
