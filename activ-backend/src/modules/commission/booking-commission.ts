export function computeBookingCommission(totalAmount: number, commissionPercent: number, snapshot?: unknown) {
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
    return {
      commissionPercent: applied.rateBps / 100,
      grossPlatformFee: commissionPaise / 100,
      gstOnCommission: 0,
      partnerEntitlement: Math.max(partnerBasePaise - commissionPaise, 0) / 100,
      settlementStatus: 'NOT_TRACKED',
      financialAmountsVerified: true,
    };
  }
  const round2 = (amount: number) => Math.round(amount * 100) / 100;
  const grossPlatformFee = round2((totalAmount * commissionPercent) / 100);
  const gstOnCommission = round2(grossPlatformFee * 0.18);
  const partnerEntitlement = round2(totalAmount - grossPlatformFee - gstOnCommission);
  return { commissionPercent, grossPlatformFee, gstOnCommission, partnerEntitlement,
    settlementStatus: 'NOT_TRACKED', financialAmountsVerified: false };
}
