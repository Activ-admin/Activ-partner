export const ESTIMATED_TDS_RATE_BPS = 10;

function estimatedTdsPaise(entitlementPaise: number | null) {
  if (entitlementPaise == null || !Number.isSafeInteger(entitlementPaise)) return null;
  const gross = BigInt(entitlementPaise);
  return Number((gross * BigInt(ESTIMATED_TDS_RATE_BPS) + 5_000n) / 10_000n);
}

export function computeBookingCommission(totalAmount: number, commissionPercent: number | null | undefined, snapshot?: unknown) {
  const financial = snapshot && typeof snapshot === 'object' && 'financial' in snapshot
    ? (snapshot as any).financial
    : null;
  const snapshotRecord = snapshot && typeof snapshot === 'object'
    ? snapshot as any
    : null;
  const applied = financial?.partnerCommission;
  const schemaVersion = snapshotRecord?.schemaVersion;
  const frozenGst = snapshotRecord?.gst?.partnerCommission?.totalPaise;
  const hasFrozenGst = Number.isSafeInteger(frozenGst);
  const frozenEntitlement = financial?.partnerEntitlementPaise;
  if (
    Number.isSafeInteger(financial?.partnerNetBasePaise) &&
    Number.isSafeInteger(applied?.amountPaise) &&
    Number.isInteger(applied?.rateBps)
  ) {
    const partnerBasePaise = financial.partnerNetBasePaise as number;
    const commissionPaise = applied.amountPaise as number;
    const gstPaise = Number(frozenGst);
    const isSchema3 = schemaVersion === 3;
    const entitlementPaise = Number.isSafeInteger(frozenEntitlement)
      ? frozenEntitlement
      : hasFrozenGst
        ? Math.max(partnerBasePaise - commissionPaise - gstPaise, 0)
        : !isSchema3
          ? Math.max(partnerBasePaise - commissionPaise, 0)
        : null;
    const estimatedTds = estimatedTdsPaise(entitlementPaise);
    return {
      commissionPercent: applied.rateBps / 100,
      grossPlatformFee: commissionPaise / 100,
      gstOnCommission: hasFrozenGst ? gstPaise / 100 : isSchema3 ? null : 0,
      partnerEntitlement: entitlementPaise == null ? null : entitlementPaise / 100,
      estimatedTdsRateBps: estimatedTds == null ? null : ESTIMATED_TDS_RATE_BPS,
      estimatedTdsPaise: estimatedTds,
      estimatedNetPayoutPaise: estimatedTds == null ? null : entitlementPaise! - estimatedTds,
      settlementStatus: 'NOT_TRACKED',
      financialAmountsVerified: isSchema3
        ? hasFrozenGst && Number.isSafeInteger(frozenEntitlement)
        : true,
    };
  }
  if (
    !Number.isFinite(totalAmount) ||
    typeof commissionPercent !== 'number' ||
    !Number.isFinite(commissionPercent) ||
    commissionPercent < 0 ||
    commissionPercent > 100
  ) {
    return {
      commissionPercent: null,
      grossPlatformFee: null,
      gstOnCommission: null,
      partnerEntitlement: null,
      settlementStatus: 'NOT_TRACKED',
      financialAmountsVerified: false,
      financialAmountsAvailable: false,
      estimatedTdsRateBps: null,
      estimatedTdsPaise: null,
      estimatedNetPayoutPaise: null,
    };
  }
  const round2 = (amount: number) => Math.round(amount * 100) / 100;
  const grossPlatformFee = round2((totalAmount * commissionPercent) / 100);
  const gstOnCommission = round2(grossPlatformFee * 0.18);
  const partnerEntitlement = round2(totalAmount - grossPlatformFee - gstOnCommission);
  const estimatedEntitlementPaise = Math.round(partnerEntitlement * 100);
  const estimatedTds = estimatedTdsPaise(estimatedEntitlementPaise);
  return { commissionPercent, grossPlatformFee, gstOnCommission, partnerEntitlement,
    settlementStatus: 'NOT_TRACKED', financialAmountsVerified: false,
    estimatedTdsRateBps: estimatedTds == null ? null : ESTIMATED_TDS_RATE_BPS,
    estimatedTdsPaise: estimatedTds,
    estimatedNetPayoutPaise: estimatedTds == null
      ? null
      : estimatedEntitlementPaise - estimatedTds,
  };
}
