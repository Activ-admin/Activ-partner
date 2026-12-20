export function computeBookingCommission(totalAmount: number, commissionPercent: number | null | undefined, snapshot?: unknown) {
  const financial = snapshot && typeof snapshot === 'object' && 'financial' in snapshot
    ? (snapshot as any).financial
    : null;
  const applied = financial?.partnerCommission;
  if (
    Number.isSafeInteger(financial?.partnerNetBasePaise) &&
    Number.isSafeInteger(applied?.amountPaise) &&
    Number.isInteger(applied?.rateBps)
  ) {
    const partnerBasePaise = financial.partnerNetBasePaise as number;
    const commissionPaise = applied.amountPaise as number;
    const gstPaise = Number(financial?.gst?.partnerCommission?.totalPaise ?? 0);
    return {
      commissionPercent: applied.rateBps / 100,
      grossPlatformFee: commissionPaise / 100,
      gstOnCommission: Number.isSafeInteger(gstPaise) ? gstPaise / 100 : null,
      partnerEntitlement: Number.isSafeInteger(gstPaise)
        ? Math.max(partnerBasePaise - commissionPaise - gstPaise, 0) / 100
        : null,
      settlementStatus: 'NOT_TRACKED',
      financialAmountsVerified: true,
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
    };
  }
  const round2 = (amount: number) => Math.round(amount * 100) / 100;
  const grossPlatformFee = round2((totalAmount * commissionPercent) / 100);
  const gstOnCommission = round2(grossPlatformFee * 0.18);
  const partnerEntitlement = round2(totalAmount - grossPlatformFee - gstOnCommission);
  return { commissionPercent, grossPlatformFee, gstOnCommission, partnerEntitlement,
    settlementStatus: 'NOT_TRACKED', financialAmountsVerified: false };
}
