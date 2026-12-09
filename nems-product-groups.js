'use strict';

const groups = ['NON_FOOD','FRESH_FROZEN','FOOD','UNCLASSIFIED'];

// Raw categories come from the master list. Match explicit labels only.
function effectiveProductGroup(alias) {
    const category = `TRIM(REGEXP_REPLACE(UPPER(COALESCE(${alias}.category,'')), '[^A-Z0-9]+', ' ', 'g'))`;
    return `COALESCE(${alias}.nems_product_group, CASE
        WHEN ${category} IN ('NON FOOD','NONFOOD','NON FOODS','GENERAL MERCHANDISE','HOUSEHOLD','PERSONAL CARE') THEN 'NON_FOOD'
        WHEN ${category} IN ('FRESH FROZEN','FRESH AND FROZEN','FRESH','FRESH FOOD','FRESH FOODS','FROZEN','FROZEN FOOD','FROZEN FOODS') THEN 'FRESH_FROZEN'
        WHEN ${category} IN ('FOOD','FOODS','DRY FOOD','DRY FOODS','PACKAGED FOOD','PACKAGED FOODS') THEN 'FOOD'
        ELSE 'UNCLASSIFIED'
    END)`;
}

module.exports = {groups,effectiveProductGroup};
