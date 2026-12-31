# PERUS INTELLIGENCE — INDEPENDENT BUSINESS INTELLIGENCE PLATFORM

Act as a senior data engineer, analytics architect and business intelligence developer.

Build Perus Intelligence as an integrated module of Perus Cloud.

It must support both Perus users and businesses using other POS, ERP, accounting and inventory systems.

Perus Intelligence must never require a business to purchase or use Perus POS.

## 1. ONBOARDING

A business registers through Perus Cloud.

It can select:
- Using Perus POS.
- Using another POS.
- Using an accounting system.
- Using spreadsheets.
- Using multiple systems.

Create an integration onboarding wizard.

## 2. DATA INGESTION

Support:
- CSV uploads.
- XLSX Excel uploads.
- REST API integrations.
- Webhooks.
- Scheduled data imports.
- Supported third-party POS integrations.
- Accounting system integrations.
- Database connectors where secure and authorised.

Build a connector framework.

Do not assume all external systems use the same data structures.

## 3. DATA IMPORT ENGINE

Implement:
- File validation.
- Column detection.
- Column mapping.
- Data type detection.
- Date and currency parsing.
- Duplicate detection.
- Data cleaning.
- Missing value detection.
- Schema validation.
- Import previews.
- Import error reports.
- Import history.
- Re-import handling.

Allow businesses to map their existing fields to Perus standard fields.

For example:

External field: Item Description
Perus field: product_name

External field: Qty Sold
Perus field: quantity_sold

External field: Net Amount
Perus field: net_sales

Support custom mappings and saved import templates.

## 4. DATA ARCHITECTURE

Implement an ingestion and analytics architecture with clear separation between:

- Raw imported data.
- Validated and cleaned data.
- Standardised business entities.
- Analytical datasets.
- Reporting models.

Preserve source records and import provenance.

Never silently modify original imported information.

Support incremental imports and full refreshes.

## 5. BUSINESS INTELLIGENCE

Build analytical modules for:

Sales:
- Daily sales.
- Weekly sales.
- Monthly sales.
- Revenue trends.
- Sales growth.
- Sales by product.
- Sales by category.
- Sales by location.
- Sales by employee.

Inventory:
- Stock levels.
- Stock turnover.
- Slow-moving products.
- Dead stock.
- Fast-moving products.
- Stockout analysis.
- Reorder recommendations.
- Inventory valuation.
- Excess stock.

Profitability:
- Gross profit.
- Gross margin.
- Cost of goods sold.
- Product profitability.
- Category profitability.
- Branch profitability.

Customers:
- Repeat purchases.
- Customer retention.
- Customer purchase frequency.
- Customer segmentation.
- Customer lifetime value where data supports it.

Suppliers:
- Supplier performance.
- Purchase trends.
- Lead times where recorded.
- Price changes.

## 6. INTELLIGENCE AND FORECASTING

Implement practical analytical capabilities.

Include:
- Sales forecasting.
- Demand forecasting.
- Stock replenishment recommendations.
- Slow-moving stock detection.
- Anomaly detection.
- Seasonal analysis.
- Sales trend analysis.

Distinguish measured facts from predictions.

Display confidence and data-quality limitations.

Do not generate invented financial metrics.

For example, do not calculate profit where cost data is missing.

## 7. REPORTING

Build:
- Interactive dashboards.
- Custom date ranges.
- Filters.
- Comparisons.
- Downloadable reports.
- Excel exports.
- PDF reports.
- Scheduled reports.
- Email delivery.

## 8. EXTERNAL API

Create secure APIs so other software companies can integrate with Perus Intelligence.

Support:
- API keys.
- OAuth where appropriate.
- Webhooks.
- Rate limits.
- Integration logs.
- Data permissions.
- Tenant isolation.
- API documentation.

## 9. USER EXPERIENCE

The onboarding process should allow an ordinary business owner to:

1. Create an account.
2. Add a business.
3. Upload an Excel file.
4. Map its columns.
5. Preview the data.
6. Validate the data.
7. Import the records.
8. Open the dashboard.
9. View actionable insights.

The process should not require programming knowledge.

## 10. TESTING

Test:
- Large Excel files.
- Invalid files.
- Duplicate imports.
- Incomplete datasets.
- Different currencies.
- Different date formats.
- Missing costs.
- Incorrect product mappings.
- External API failures.
- Scheduled imports.

Build this as a real independent intelligence platform, not merely a dashboard displaying Perus POS sales.