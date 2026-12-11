import { describe, expect, it } from 'vitest';
import {
  computeWorkbookCounts,
  getSql,
  makeDatabase,
  normalizeDaily,
  readDatabase,
  validateWorkbookBeforeImport,
  type FarmWorkbookData,
} from './sqliteWorkbook';

function sampleData(): FarmWorkbookData {
  const TINY_PNG_DATA_URL =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  return {
    batches: [
      {
        id: '20260927-001-Pen 1',
        registrationId: 1,
        batchId: '20260927-001-Pen 1',
        receivedDate: '2026-09-27',
        ageAtArrival: 126,
        arrivalWeight: 1350,
        quantityReceived: 5000,
        breed: 'ISA Brown',
        birdType: 'Layer',
        active: true,
        farmId: 1,
        unitId: 'unit_pen_1',
        buildingName: 'Pen 1',
        hatchery: 'CHI',
      },
    ],
    daily: [
      {
        id: 'rec_1',
        dailyRecordId: 1,
        batchId: '20260927-001-Pen 1',
        unitId: 'unit_pen_1',
        unitName: 'Pen 1',
        recordDate: '2026-10-01',
        reconciliation: 0,
        actualFlockCount: 4998,
        mortality: 2,
        culled: 0,
        sold: 0,
        lab: 0,
        waterIntakeLiters: 120,
        temperatureC: 27,
        humidity: 65,
        bodyWeightG: 1420,
        bodyWeightUnit: 'g',
        dayLengthMin: 960,
        notes: 'Good intake',
        eggProduction: {
          cratesProduced: 10,
          piecesProduced: 5,
          crackedProduced: 1,
          damagedProduced: 0,
          eggWeight: 58.2,
        },
        eggCollections: [
          {
            collectionId: '',
            label: 'Morning',
            collectionTime: '10:00',
            cratesProduced: 10,
            piecesProduced: 5,
            crackedProduced: 1,
            damagedProduced: 0,
            eggWeight: 58.2,
          },
        ],
        mortalityLogs: [],
        bodyWeightSamples: [],
        feedUsage: [
          { productUniqueId: 'Layer Mash_1', bagUsed: 4, kilogramsUsed: 100 },
          { productUniqueId: 'Layer Mash_2', bagUsed: 1, kilogramsUsed: 25 },
        ],
        medicationUsage: [],
        approvalStatus: 'approved',
        recordedBy: 'Manager',
        recordedByUid: 'uid-1',
      },
    ],
    products: [
      {
        id: '1',
        productId: 1,
        productName: 'Layer Mash',
        category: 'Feed',
        standardCost: 14000,
        listPrice: 15000,
        reorderLevel: 10,
        targetLevel: 50,
        description: '',
      },
    ],
    customers: [
      {
        id: '1',
        customerId: 1,
        companyName: 'Walkin',
        contactPerson: '',
        businessPhone: '',
        homePhone: '',
        address: '',
        city: '',
        notes: '',
        openingBalance: 0,
        partyType: 'customer',
      },
    ],
    orders: [
      {
        id: '1',
        purchaseId: 1,
        recordDate: '2026-10-01',
        orderType: 'Sale',
        customerId: 1,
        partyType: 'customer',
        status: 'Posted',
        dueDate: null,
        deliveredBy: '',
        invoiceId: 'INV-2026-000001',
        notes: '',
        totalAmount: 52000,
        items: [
          {
            detailsId: 101,
            productName: 'Pen 1 (Big egg)',
            productUniqueId: 'Pen 1 (Big egg)_1',
            category: 'Egg',
            quantity: 10,
            unitPrice: 5200,
            discount: 0,
            totalPrice: 52000,
          },
        ],
        stockMovementIds: ['1__0'],
      },
    ],
    payments: [
      {
        id: '1',
        paymentId: 1,
        customerId: 1,
        paymentDate: '2026-10-01',
        amountPaid: 52000,
        paymentChannel: 'Bank',
        paymentType: 'receipt',
        purchaseId: 1,
        allocations: [{ invoiceId: 'INV-2026-000001', amount: 52000 }],
        partyType: 'customer',
      },
    ],
    expenses: [
      {
        id: '1',
        expenseId: 1,
        expenseDate: '2026-10-01',
        category: 'Utilities & Fuel',
        description: 'Generator diesel',
        amount: 15000,
        paymentChannel: 'Cash',
        batchId: '',
        recordedBy: 'Admin',
        createdAt: '2026-10-01T12:00:00.000Z',
      },
    ],
    adjustments: [],
    stockMovements: [
      {
        id: '1__0',
        productId: 1,
        productName: 'Pen 1 (Big egg)',
        quantity: 10,
        unit: 'crates',
        movementType: 'sale',
        referenceId: 'INV-2026-000001',
        unitCost: 5200,
        movementDate: '2026-10-01',
        notes: 'Sale order #1',
        recordedBy: 'admin@farm.ng',
        createdAt: '2026-10-01T12:00:00.000Z',
        sourceOrderId: '1',
        sourceItemIndex: 0,
      },
    ],
    targetProduction: [
      {
        id: 'week_20',
        week: 20,
        hdp: 0.72,
        cdp: 0.7,
        feedIntakeMin: 105,
        feedIntakeMax: 112,
        bodyWeightMin: 1550,
        bodyWeightMax: 1650,
        eggWeight: 56,
        fccrEgg: 2.1,
        fcrWeight: 2.3,
        mortalityTarget: 0.001,
      },
    ],
    staff: [
      {
        id: 'staff_1',
        staffId: 1,
        employeeNumber: 'EMP-001',
        photoBase64: TINY_PNG_DATA_URL,
        surname: 'Okafor',
        firstName: 'Ada',
        otherName: '',
        gender: 'Female',
        maritalStatus: 'Single',
        phone: '08000000000',
        mobile: '08000000000',
        email: 'ada@farm.ng',
        address: 'Farm Quarters',
        dateOfBirth: '1995-03-14',
        department: 'Poultry Operations',
        assignedUnit: 'Pen 1',
        assignedUnitIds: ['unit_pen_1'],
        positionName: 'Pen Supervisor',
        employmentDate: '2026-01-10',
        employmentStatus: 'Active',
        statusId: 1,
        authUid: 'auth-ada',
        username: 'ada',
        accountActive: true,
        accountRole: 'manager',
        inviteStatus: 'accepted',
        bank: { bankName: 'First Bank', accountNumber: '1234567890', accountName: 'Ada Okafor' },
        contract: {
          startDate: '2026-01-10',
          endDate: null,
          positionId: 1,
          contractTypeId: 1,
          salary: 120000,
          remark: 'Confirmed',
        },
        guarantor: null,
        nextOfKin: null,
      },
    ],
    lookups: [
      {
        id: 'buildings',
        items: [{ id: 1, name: 'Pen 1', capacity: 5000 }],
      },
    ],
    farmConfig: [
      {
        id: 'info',
        farmName: 'Sunrise Poultry Farm',
        farmCode: 'SPF-01',
        address: 'Kilometre 5',
        phone: '08001112222',
        email: 'hello@sunrisepoultry.ng',
        operationalStatus: 'Active',
        logoBase64: TINY_PNG_DATA_URL,
      },
      {
        id: 'settings',
        dateFormat: 'YYYY-MM-DD',
        currencySymbol: '₦',
        eggsPerCrate: 30,
        kgPerFeedBag: 25,
        lowStockAlertThreshold: 10,
        enableOfflineSyncBadge: true,
      },
      {
        id: 'structure',
        items: [
          {
            id: 'unit_pen_1',
            code: 'PEN-01',
            name: 'Pen 1',
            unitType: 'pen',
            parentId: 'unit_layer_section',
            capacity: 5000,
            displayOrder: 10,
            active: true,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        ],
      },
    ],
    summaries: [
      {
        id: 'farmTotals',
        updatedAt: '2026-10-01T12:00:00.000Z',
        counts: { batches: 1, dailyRecords: 1, orders: 1, payments: 1, customers: 1, expenses: 1 },
      },
    ],
  };
}

describe('sqliteWorkbook', () => {
  it('generates a complete blank template containing all farm and coop tables', async () => {
    const bytes = await makeDatabase();
    const SQL = await getSql();
    const db = new SQL.Database(bytes);
    try {
      const tableResult = db.exec(`SELECT name FROM sqlite_master WHERE type = 'table'`)[0];
      const names = new Set((tableResult?.values ?? []).map((row) => String(row[0])));
      [
        'Metadata',
        'Batches',
        'DailyRecords',
        'DailyEggProduction',
        'EggCollections',
        'MortalityLogs',
        'BodyWeightSamples',
        'FeedUsage',
        'MedicationUsage',
        'FeedStockAdjustments',
        'Products',
        'CustomersVendors',
        'Orders',
        'OrderItems',
        'OrderStockMovements',
        'Payments',
        'PaymentAllocations',
        'Expenses',
        'StockMovements',
        'TargetProduction',
        'Staff',
        'Lookups',
        'FarmConfig',
        'Summaries',
        'Images',
      ].forEach((table) => {
        expect(names.has(table)).toBe(true);
      });
    } finally {
      db.close();
    }
  });

  it('round-trips full farm and coop data including config, lookups, targets, staff, movements, summaries, and images', async () => {
    const data = sampleData();
    const bytes = await makeDatabase(data);
    const parsed = await readDatabase(bytes.slice().buffer);

    expect(parsed.Batches).toHaveLength(1);
    expect(parsed.DailyRecords).toHaveLength(1);
    expect(parsed.DailyRecords[0].actualFlockCount).toBe(4998);
    expect(parsed.DailyRecords[0].feedUsage).toEqual([
      { productUniqueId: 'Layer Mash_1', bagUsed: 4, kilogramsUsed: 100 },
      { productUniqueId: 'Layer Mash_2', bagUsed: 1, kilogramsUsed: 25 },
    ]);
    expect(parsed.Payments[0].paymentType).toBe('receipt');
    expect(parsed.Orders[0].items).toEqual([
      expect.objectContaining({ detailsId: 101, productName: 'Pen 1 (Big egg)' }),
    ]);
    expect(parsed.Expenses[0].batchId).toBeNull();
    expect(parsed.StockMovements).toHaveLength(1);
    expect(parsed.StockMovements[0]).toMatchObject({ id: '1__0', movementType: 'sale', sourceItemIndex: 0 });
    expect(parsed.TargetProduction).toHaveLength(1);
    expect(parsed.TargetProduction[0]).toMatchObject({ id: 'week_20', week: 20, hdp: 0.72 });
    expect(parsed.Staff).toHaveLength(1);
    expect(parsed.Staff[0]).toMatchObject({
      id: 'staff_1',
      surname: 'Okafor',
      assignedUnit: 'Pen 1',
      assignedUnitIds: ['unit_pen_1'],
      accountActive: true,
      bank: { bankName: 'First Bank', accountNumber: '1234567890', accountName: 'Ada Okafor' },
    });
    expect(parsed.Lookups).toHaveLength(1);
    expect(parsed.Lookups[0].items).toEqual([{ id: 1, name: 'Pen 1', capacity: 5000 }]);
    expect(parsed.FarmConfig).toHaveLength(3);
    expect(parsed.FarmConfig.find((c) => c.id === 'structure')?.items).toHaveLength(1);
    expect(parsed.Summaries).toHaveLength(1);
    expect(parsed.Images).toHaveLength(2);
    expect(parsed.Images.every((img) => img.imageBlob instanceof Uint8Array && img.imageBlob.length > 0)).toBe(true);

    const normalized = normalizeDaily(parsed.DailyRecords[0], 2);
    expect(normalized.unitId).toBe('unit_pen_1');
    expect(normalized.unitName).toBe('Pen 1');
    expect(normalized.eggProduction).toEqual({
      cratesProduced: 10,
      piecesProduced: 5,
      crackedProduced: 1,
      damagedProduced: 0,
      eggWeight: 58.2,
    });

    const counts = computeWorkbookCounts(parsed, data);
    expect(counts.Batches).toEqual({ add: 0, update: 1 });
    expect(counts.Payments).toEqual({ add: 0, update: 1 });
    expect(counts.FarmConfig).toEqual({ add: 0, update: 3 });
    expect(counts.Staff).toEqual({ add: 0, update: 1 });
    expect(counts.Images).toEqual({ add: 0, update: 2 });
    expect(() => validateWorkbookBeforeImport(parsed, data)).not.toThrow();
  });

  it('applies SQL column edits over rawJson and restores missing photos from Images binary blobs', async () => {
    const data = sampleData();
    const bytes = await makeDatabase(data);
    const SQL = await getSql();
    const db = new SQL.Database(bytes);
    let editedBytes: Uint8Array;
    try {
      db.run(`UPDATE Staff SET assignedUnit = 'Pen 2', photoBase64 = NULL WHERE id = 'staff_1'`);
      db.run(`UPDATE Images SET dataUrl = '' WHERE id = 'staff/staff_1:photoBase64'`);
      db.run(`UPDATE TargetProduction SET hdp = 0.88 WHERE id = 'week_20'`);
      editedBytes = db.export();
    } finally {
      db.close();
    }

    const parsed = await readDatabase(editedBytes.slice().buffer);
    expect(parsed.Staff[0].assignedUnit).toBe('Pen 2');
    expect(parsed.Staff[0].bank).toEqual({
      bankName: 'First Bank',
      accountNumber: '1234567890',
      accountName: 'Ada Okafor',
    });
    expect(String(parsed.Staff[0].photoBase64)).toMatch(/^data:image\/png;base64,/);
    expect(parsed.TargetProduction[0].hdp).toBe(0.88);
  });

  it('supports legacy .db exports without Payments.paymentType and with minimal extra backup tables', async () => {
    const SQL = await getSql();
    const db = new SQL.Database();
    db.run(`
      CREATE TABLE Batches (id TEXT PRIMARY KEY, registrationId INTEGER, batchId TEXT UNIQUE, receivedDate TEXT, ageAtArrival REAL, arrivalWeight REAL, quantityReceived REAL, breed TEXT, birdType TEXT, active INTEGER, farmId INTEGER, unitId TEXT, buildingName TEXT, hatchery TEXT, closedDate TEXT, closedBy TEXT, closureReason TEXT);
      CREATE TABLE DailyRecords (id TEXT PRIMARY KEY, dailyRecordId INTEGER, batchId TEXT, unitId TEXT, unitName TEXT, recordDate TEXT, reconciliation REAL, mortality REAL, culled REAL, sold REAL, lab REAL, waterIntakeLiters REAL, temperatureC REAL, humidity REAL, bodyWeightG REAL, dayLengthMin REAL, notes TEXT);
      CREATE TABLE DailyEggProduction (dailyRecordId TEXT PRIMARY KEY, eggId INTEGER, cratesProduced REAL, piecesProduced REAL, crackedProduced REAL, damagedProduced REAL, eggWeight REAL);
      CREATE TABLE EggCollections (collectionId TEXT PRIMARY KEY, dailyRecordId TEXT, label TEXT, collectionTime TEXT, cratesProduced REAL, piecesProduced REAL, crackedProduced REAL, damagedProduced REAL, eggWeight REAL, recordedBy TEXT, recordedByUid TEXT, recordedAt TEXT);
      CREATE TABLE MortalityLogs (entryId TEXT PRIMARY KEY, dailyRecordId TEXT, eventType TEXT, count REAL, period TEXT, reason TEXT, note TEXT, recordedBy TEXT, recordedAt TEXT);
      CREATE TABLE BodyWeightSamples (sampleId TEXT PRIMARY KEY, dailyRecordId TEXT, birdsWeighed REAL, basketWeightG REAL, totalWeightG REAL, netWeightG REAL, avgWeightG REAL);
      CREATE TABLE FeedUsage (dailyRecordId TEXT, rowIndex INTEGER, feedId INTEGER, productUniqueId TEXT, bagUsed REAL, kilogramsUsed REAL);
      CREATE TABLE MedicationUsage (dailyRecordId TEXT, rowIndex INTEGER, medicationId INTEGER, productUniqueId TEXT, category TEXT, qtyUsed REAL, unit TEXT);
      CREATE TABLE Products (id TEXT PRIMARY KEY, productId INTEGER UNIQUE, productName TEXT, category TEXT, standardCost REAL, listPrice REAL, reorderLevel REAL, targetLevel REAL, description TEXT);
      CREATE TABLE CustomersVendors (id TEXT PRIMARY KEY, customerId INTEGER UNIQUE, companyName TEXT, contactPerson TEXT, businessPhone TEXT, homePhone TEXT, address TEXT, city TEXT, notes TEXT, openingBalance REAL, partyType TEXT);
      CREATE TABLE Orders (id TEXT PRIMARY KEY, purchaseId INTEGER UNIQUE, recordDate TEXT, orderType TEXT, customerId INTEGER, partyType TEXT, status TEXT, dueDate TEXT, deliveredBy TEXT, invoiceId TEXT, notes TEXT, totalAmount REAL, returnOfInvoiceId TEXT);
      CREATE TABLE OrderItems (orderId TEXT, itemIndex INTEGER, detailsId INTEGER, productName TEXT, productUniqueId TEXT, category TEXT, quantity REAL, unitPrice REAL, discount REAL, totalPrice REAL);
      CREATE TABLE OrderStockMovements (orderId TEXT, rowIndex INTEGER, stockMovementId TEXT);
      CREATE TABLE Payments (id TEXT PRIMARY KEY, paymentId INTEGER UNIQUE, customerId INTEGER, paymentDate TEXT, amountPaid REAL, paymentChannel TEXT, purchaseId INTEGER, partyType TEXT);
      CREATE TABLE PaymentAllocations (paymentId TEXT, rowIndex INTEGER, invoiceId TEXT, amount REAL);
      CREATE TABLE Expenses (id TEXT PRIMARY KEY, expenseId INTEGER UNIQUE, expenseDate TEXT, category TEXT, description TEXT, amount REAL, paymentChannel TEXT, batchId TEXT, recordedBy TEXT, createdAt TEXT);
      CREATE TABLE Staff (id TEXT PRIMARY KEY, surname TEXT);
      CREATE TABLE Images (id TEXT PRIMARY KEY, dataUrl TEXT);
      INSERT INTO CustomersVendors VALUES ('1', 1, 'Walkin', '', '', '', '', '', '', 0, 'customer');
      INSERT INTO Payments VALUES ('1', 1, 1, '2026-10-01', 5000, 'Cash', NULL, 'customer');
      INSERT INTO Staff VALUES ('1', 'Owner');
    `);
    const bytes = db.export();
    db.close();

    const parsed = await readDatabase(bytes.slice().buffer);
    expect(parsed.Payments).toHaveLength(1);
    expect(parsed.Payments[0].paymentType).toBeUndefined();
    expect(parsed.Staff).toHaveLength(1);
    expect(parsed.Staff[0]).toMatchObject({ id: '1', surname: 'Owner' });
    expect(() =>
      validateWorkbookBeforeImport(parsed, {
        batches: [],
        daily: [],
        products: [],
        customers: [],
        orders: [],
        payments: [],
        expenses: [],
        adjustments: [],
      })
    ).not.toThrow();
  });

  it('reports specific broken foreign-key links and validates allocations before import', async () => {
    const data = sampleData();
    const bytes = await makeDatabase({
      ...data,
      orders: [
        {
          ...data.orders[0],
          customerId: 999,
        },
      ],
    });

    await expect(readDatabase(bytes.slice().buffer)).rejects.toThrow(
      /Orders \(ID "1"\) -> missing CustomersVendors/
    );

    const validBytes = await makeDatabase(data);
    const parsed = await readDatabase(validBytes.slice().buffer);
    parsed.Payments[0].allocations = [{ invoiceId: 'INV-MISSING', amount: 52000 }];
    expect(() => validateWorkbookBeforeImport(parsed, data)).toThrow(/INV-MISSING was not found/);
  });
});
