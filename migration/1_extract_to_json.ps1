$ErrorActionPreference = "Stop"
$projectRoot = "c:\Users\USER\Documents\Imradex_Project\poultrylogng"
$scratchCopy = "C:\Users\USER\.gemini\antigravity\brain\59fd5673-de85-4925-82e4-fde460e0c113\scratch\audit_copy.accdb"
$rawDir = "$projectRoot\migration\raw_json"
New-Item -ItemType Directory -Force -Path $rawDir | Out-Null

# Always refresh read-only copy from original without modifying original
Copy-Item "$projectRoot\AutoxL_Farm_Solutions.accdb" $scratchCopy -Force

$tables = @(
    "tblBatchRegistration",
    "tblCustomerVendor",
    "tblDailyRecords",
    "tblEggProduction",
    "tblFeedUsage",
    "tblListBreed",
    "tblListBuildings",
    "tblListContract",
    "tblListHatchery",
    "tblListLocation",
    "tblListPositions",
    "tblListProductCategory",
    "tblListStaffStatus",
    "tblMedicationUsage",
    "tblPayments",
    "tblProducts",
    "tblPurchase",
    "tblPurchaseDetails",
    "tblStaffs",
    "tblStaffsBank",
    "tblStaffsContract",
    "tblStaffsGuarantor",
    "tblStaffsNOK",
    "tblTargetProduction"
)

$conn = New-Object -ComObject ADODB.Connection
$conn.Open("Provider=Microsoft.ACE.OLEDB.12.0;Data Source=$scratchCopy;")

$counts = @{}
foreach ($t in $tables) {
    $rs = $conn.Execute("SELECT * FROM [$t]")
    $rows = New-Object System.Collections.Generic.List[object]
    while (-not $rs.EOF) {
        $obj = [ordered]@{}
        for ($i = 0; $i -lt $rs.Fields.Count; $i++) {
            $f = $rs.Fields.Item($i)
            $name = $f.Name
            $val = $f.Value
            # Skip Access Attachment complex field in tblStaffs (handle separately if needed)
            if ($t -eq "tblStaffs" -and $name -eq "passport") {
                $obj[$name] = $null
                continue
            }
            if ($val -is [System.DBNull] -or $null -eq $val) {
                $obj[$name] = $null
            } elseif ($val -is [System.DateTime]) {
                $obj[$name] = $val.ToString("yyyy-MM-ddTHH:mm:ss")
            } else {
                $obj[$name] = $val
            }
        }
        $rows.Add($obj)
        $rs.MoveNext()
    }
    $rs.Close()
    $counts[$t] = $rows.Count
    $jsonPath = "$rawDir\$t.json"
    # ConvertTo-Json with -Compress for compact storage; ensure array even for 1 row
    if ($rows.Count -eq 0) {
        "[]" | Out-File $jsonPath -Encoding UTF8
    } elseif ($rows.Count -eq 1) {
        "[" + ($rows[0] | ConvertTo-Json -Depth 5 -Compress) + "]" | Out-File $jsonPath -Encoding UTF8
    } else {
        $rows | ConvertTo-Json -Depth 5 -Compress | Out-File $jsonPath -Encoding UTF8
    }
    Write-Output "Exported $t : $($rows.Count) rows"
}

$counts | ConvertTo-Json -Depth 3 | Out-File "$projectRoot\migration\access_counts.json" -Encoding UTF8
$conn.Close()
Write-Output "EXTRACTION_DONE"
