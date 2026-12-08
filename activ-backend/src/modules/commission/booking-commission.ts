export function computeBookingCommission(totalAmount: number, commissionPercent: number, snapshot?: unknown) {
  const financial = snapshot && typeof snapshot === 'object' && 'financial' in snapshot
    ? (snapshot as any).financial
    : null;
  const applied = financial?.partnerCommission;
  if (
    Number.isSafeInteger(financial?.slotAmountPaise) &&
    Number.isSafeInteger(applied?.amountPaise) &&
    Number.isInteger(applied?.rateBps)
  ) {
    const gross = financial.slotAmountPaise / 100;
    const grossPlatformFee = applied.amountPaise / 100;
    return {
      commissionPercent: applied.rateBps / 100,
      grossPlatformFee,
      gstOnCommission: 0,
      partnerEntitlement: Math.round((gross - grossPlatformFee) * 100) / 100,
      settlementStatus: 'NOT_TRACKED',
    };
  }
  const round2 = (amount: number) => Math.round(amount * 100) / 100;
  const grossPlatformFee = round2((totalAmount * commissionPercent) / 100);
  const gstOnCommission = round2(grossPlatformFee * 0.18);
  const partnerEntitlement = round2(totalAmount - grossPlatformFee - gstOnCommission);
  return { commissionPercent, grossPlatformFee, gstOnCommission, partnerEntitlement, settlementStatus: 'NOT_TRACKED' };
}
