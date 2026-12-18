import React, { useState } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  MapPin,
  Clock,
  Tag,
  User,
  Building2,
  Star,
  DollarSign,
  Image,
  ClipboardList,
  Calendar,
  Link2,
  CheckSquare,
  ShieldCheck,
  Radio,
  Trash2,
  RefreshCw,
  FileText,
  Landmark,
  Pencil,
} from 'lucide-react';
import { PartnerEditor } from '../partners/PartnerEditor';
import { VenueSectionEditor, sectionTitles, type VenueEditSection } from './VenueSectionEditor';
import { venuesApi } from '../../api/venues.api';
import { gstVerificationApi } from '../../api/gst-verification.api';
import { activityLogoUrl } from '../../utils/activityLogos';
import { Badge } from '../../components/ui/Badge';
import { formatIndiaDate } from '../../utils/indiaDate';
import { weekdayOrder, weekdays } from '../../utils/weekdays';
import { ApproveModal } from './ApproveModal';
import { RejectModal } from './RejectModal';
import { RequestChangesModal } from './RequestChangesModal';
import { useToast } from '../../hooks/useToast';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import type { Venue, VenueAnswer, VenueImage, VenueService, BankAccount } from '../../types';
import { openAdminDocument, resolveAssetUrl } from '../../utils/documents';

const assetUrl = resolveAssetUrl;

type GalleryPhoto = Pick<VenueImage, 'imageUrl' | 'caption' | 'isPrimary'>;
type CategoryGallery = {
  name: string;
  status?: string;
  services: { id: string; name: string; photos: GalleryPhoto[] }[];
};

function activityAvailabilityLabel(service: VenueService) {
  const st = String(service.status || '').toLowerCase();
  if (st === 'archived') return 'Archived';
  if (st === 'suspended' || (st === 'approved' && service.isActive === false)) {
    return 'Suspended';
  }
  if (service.isActive === false) return 'Inactive';
}

function PhotoGrid({ photos, label }: { photos: GalleryPhoto[]; label: string }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {photos.map((photo, index) => (
        <div key={`${photo.imageUrl}-${index}`} className="relative aspect-video overflow-hidden rounded-lg bg-gray-100">
          <img src={assetUrl(photo.imageUrl)} alt={photo.caption || `${label} photo ${index + 1}`}
            loading="lazy" className="h-full w-full object-cover" />
          {photo.isPrimary && (
            <span className="absolute left-1 top-1 rounded bg-primary-600 px-1.5 py-0.5 text-xs font-medium text-white">
              Cover
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

const questionLabel = (answer: VenueAnswer) => {
  const question = typeof answer.question === 'object' ? (answer.question as any) : null;
  const label = question?.questionText ?? question?.question ?? question?.title ?? question?.label;
  return typeof label === 'string' && label.trim().length > 0 ? label.trim() : null;
};

function parseTimeMinutes(value: string): number {
  const match = value.trim().match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i);
  if (!match) return Number.NaN;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  if (match[3]) hour = (hour % 12) + (match[3].toUpperCase() === 'PM' ? 12 : 0);
  return hour * 60 + minute;
}

function dayOperatingHours(slots?: Array<{ openTime: string; closeTime: string }>): string | null {
  const valid = (slots ?? []).filter(s => s.openTime?.trim() && s.closeTime?.trim() && s.openTime !== '-' && s.closeTime !== '-');
  if (!valid.length) return null;
  let start = valid[0].openTime;
  let end = valid[0].closeTime;
  let minOpen = parseTimeMinutes(start);
  let maxClose = parseTimeMinutes(end);
  for (const slot of valid.slice(1)) {
    const open = parseTimeMinutes(slot.openTime);
    const close = parseTimeMinutes(slot.closeTime);
    if (Number.isFinite(open) && (!Number.isFinite(minOpen) || open < minOpen)) { minOpen = open; start = slot.openTime; }
    if (Number.isFinite(close) && (!Number.isFinite(maxClose) || close > maxClose)) { maxClose = close; end = slot.closeTime; }
  }
  return `${start} – ${end}`;
}

const InfoRow: React.FC<{ label: string; value?: string | null }> = ({ label, value }) =>
  value ? (
    <div className="detail-row">
      <span className="text-xs text-gray-400 pt-0.5">{label}</span>
      <span className="min-w-0 text-sm text-gray-800 [overflow-wrap:anywhere]">{value}</span>
    </div>
  ) : null;

const KycDocImage: React.FC<{ label: string; src?: string | null }> = ({ label, src }) => {
  const resolvedSrc = assetUrl(src);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState('');
  return resolvedSrc ? (
    <div>
      <p className="text-xs text-gray-400 mb-1.5">{label}</p>
      <button
        type="button"
        disabled={opening}
        onClick={async () => {
          setOpening(true); setOpenError('');
          try { await openAdminDocument(resolvedSrc); }
          catch (err: any) { setOpenError(err?.message || 'Document could not be opened.'); }
          finally { setOpening(false); }
        }}
        className="flex w-full max-w-xs items-center gap-3 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm font-medium text-gray-700 hover:border-primary-300 hover:text-primary-600"
      >
        <FileText size={22} />
        {opening ? 'Opening document...' : 'Open document'}
      </button>
      {openError && <p className="mt-2 max-w-xs text-xs text-red-500">{openError}</p>}
    </div>
  ) : null;
};

export const VenueDetail: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { success, error } = useToast();

  const [partnerEditorSection, setPartnerEditorSection] = useState<'profile' | 'bank' | null>(null);
  const [venueEditor, setVenueEditor] = useState<VenueEditSection | null>(null);
  const [approveOpen, setApproveOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [changesOpen, setChangesOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [liveOpen, setLiveOpen] = useState(false);
  const [detailsEmailOpen, setDetailsEmailOpen] = useState(false);

  const { data, isLoading, isError, error: loadError, refetch, isFetching } = useQuery({
    queryKey: ['venue', id],
    queryFn: () => venuesApi.getById(id!),
    enabled: !!id,
    gcTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    retry: (failureCount, err: any) =>
      ![401, 403, 404].includes(err?.response?.status) && failureCount < 2,
  });

  const venue: Venue | undefined = data?.data?.data;
  const isSuspending = venue?.status === 'approved';

  const approveDocuments = useMutation({
    mutationFn: async ({
      documentsUpdatedAt,
      gstVerificationId,
    }: {
      documentsUpdatedAt?: string | null;
      gstVerificationId?: string | null;
    }) => {
      if (documentsUpdatedAt) {
        await venuesApi.approveLegalDocuments(id!, documentsUpdatedAt);
      }
      if (gstVerificationId) {
        await gstVerificationApi.approve(gstVerificationId);
      }
    },
    onSuccess: () => success('Documents approved successfully.'),
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['venue', id] }),
        queryClient.invalidateQueries({ queryKey: ['gst-verifications'] }),
      ]);
    },
    onError: (err: any) => error(err?.response?.data?.message ?? 'Failed to approve documents'),
  });

  const approveMutation = useMutation({
    mutationFn: () => venuesApi.approve(id!),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['venue', id] });
      queryClient.invalidateQueries({ queryKey: ['venues'] });
      success('Venue approved successfully!');
      setApproveOpen(false);
    },
    onError: (err: any) => error(err?.response?.data?.message ?? 'Failed to approve'),
  });

  const rejectMutation = useMutation({
    mutationFn: (reason: string) => venuesApi.processApproval(id!, {
      status: isSuspending ? 'suspended' : 'rejected', reason,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['venue', id] });
      queryClient.invalidateQueries({ queryKey: ['venues'] });
      success(isSuspending ? 'Venue suspended.' : 'Venue rejected.');
      setRejectOpen(false);
    },
    onError: (err: any) => error(err?.response?.data?.message ?? (isSuspending ? 'Failed to suspend' : 'Failed to reject')),
  });

  const liveMutation = useMutation({
    mutationFn: () => venuesApi.makeLive(id!),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['venue', id] });
      queryClient.invalidateQueries({ queryKey: ['venues'] });
      success('Venue is now live for users.');
      setLiveOpen(false);
    },
    onError: (err: any) => error(err?.response?.data?.message ?? 'Failed to make venue live'),
  });

  const detailsEmailMutation = useMutation({
    mutationFn: () => venuesApi.requestLiveDetails(id!),
    onSuccess: () => {
      success('Partner was emailed the remaining details to complete.');
      setDetailsEmailOpen(false);
    },
    onError: (err: any) => error(err?.response?.data?.message ?? 'Failed to email partner'),
  });

  const requestChangesMutation = useMutation({
    mutationFn: (reason: string) => venuesApi.requestChanges(id!, reason),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['venue', id] });
      queryClient.invalidateQueries({ queryKey: ['venues'] });
      success('Change request sent to partner.');
      setChangesOpen(false);
    },
    onError: (err: any) => error(err?.response?.data?.message ?? 'Failed to send request'),
  });

  const deleteMutation = useMutation({
    mutationFn: () => venuesApi.delete(id!),
    onSuccess: (response) => {
      queryClient.invalidateQueries({ queryKey: ['venues'] });
      queryClient.invalidateQueries({ queryKey: ['venues-dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
      success(response.data.message);
      navigate('/venues', { replace: true });
    },
    onError: (err: any) => error(err?.response?.data?.message ?? 'Failed to delete venue'),
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-32 text-gray-400">
        Loading venue details...
      </div>
    );
  }

  if (isError) {
    const status = (loadError as any)?.response?.status;
    const message = status === 404 ? 'Venue not found.'
      : status === 401 ? 'Your session has expired. Please sign in again.'
      : status === 403 ? 'You do not have permission to view this venue.'
      : 'Unable to load venue details. Please try again.';
    return (
      <div className="flex flex-col items-center justify-center gap-4 py-32 text-gray-400" role="alert">
        <p>{message}</p>
        {![401, 403, 404].includes(status) && (
          <button type="button" onClick={() => void refetch()} disabled={isFetching}
            className="btn-primary flex items-center gap-2">
            <RefreshCw size={16} /> {isFetching ? 'Retrying...' : 'Retry'}
          </button>
        )}
      </div>
    );
  }

  if (!venue) {
    return (
      <div className="flex items-center justify-center py-32 text-gray-400">
        Venue details are unavailable.
      </div>
    );
  }

  // venue.partner is a flat merged user+partner object from the API
  const partner = typeof venue.partner === 'object' ? (venue.partner as any) : null;
  const hasPendingLegalDocs = partner?.aadhaarPendingReview || partner?.panPendingReview || partner?.gstPendingReview;
  const hasPendingGstVerification = partner?.gstVerificationStatus === 'pending';
  const pendingDocuments = hasPendingLegalDocs || hasPendingGstVerification;
  const partnerId = venue.partnerId || partner?.id;
  const bankAccount: BankAccount | null | undefined = venue.bankAccount ?? (partner?.bankAccountNumber ? {
    id: '',
    partnerId: venue.partnerId,
    accountHolderName: partner.bankAccountHolderName || '',
    bankName: partner.bankName || '',
    accountNumber: partner.bankAccountNumber,
    ifscCode: partner.bankIfscCode || '',
    accountType: partner.bankAccountType || '',
    branchName: partner.bankBranchName,
    cancelledChequeUrl: partner.bankCancelledChequeUrl,
    status: (partner.bankStatus as any) || 'under_review',
    createdAt: '',
    updatedAt: '',
  } : null);
  const partnerName = [partner?.firstName, partner?.lastName]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .join(' ')
    .trim();
  const category = typeof venue.category === 'object' ? (venue.category as any) : null;
  const amenities: string[] = Array.isArray(venue.amenities) ? venue.amenities : [];

  // All categories (multi-category support)
  const listedCategories: any[] = Array.isArray(venue.categories) && venue.categories.length > 0
    ? venue.categories
    : category ? [category] : [];
  const selectedCategoryIds = new Set((venue.services ?? [])
    .filter((service) => String(service.status) !== 'archived')
    .map((service) => service.categoryId));
  const allCategories = listedCategories.filter((category, index, items) =>
    (!Array.isArray(venue.services) || selectedCategoryIds.has(category.id)) &&
    items.findIndex((item) => item.id === category.id) === index,
  );

  const galleryServices = [...(venue.services ?? []), ...(venue.archivedServices ?? [])];
  const categoryNames = new Map<string, string>(listedCategories.map(category => [category.id, category.name]));
  for (const service of galleryServices) {
    const categoryId = service.categoryId || service.category?.id;
    if (categoryId && !categoryNames.has(categoryId)) {
      categoryNames.set(categoryId, service.category?.name || service.name);
    }
  }
  const amenityGroups = new Map<string, { name: string; amenities: Set<string> }>();
  for (const service of venue.services ?? []) {
    if (service.status === 'archived' || !service.amenities?.length) continue;
    const categoryId = service.categoryId || service.category?.id;
    const key = categoryId || service.id;
    const name = categoryNames.get(key) ?? service.name;
    const group = amenityGroups.get(key) ?? { name, amenities: new Set<string>() };
    for (const amenity of service.amenities) group.amenities.add(amenity);
    amenityGroups.set(key, group);
  }
  const images = venue.images ?? [];
  const imagesByService = new Map<string, VenueImage[]>();
  for (const image of images) {
    if (!image.venueServiceId) continue;
    const photos = imagesByService.get(image.venueServiceId) ?? [];
    photos.push(image);
    imagesByService.set(image.venueServiceId, photos);
  }
  const categoryGalleries = new Map<string, CategoryGallery>();
  const activityPhotoUrls = new Set<string>();
  for (const service of galleryServices) {
    const savedPhotos = new Map((imagesByService.get(service.id) ?? []).map(photo => [photo.imageUrl, photo]));
    const cover = service.coverImageUrl || service.imageUrl;
    const urls = [...new Set([...savedPhotos.keys(), ...(service.imageUrls ?? []), ...(cover ? [cover] : [])])];
    if (!urls.length) continue;
    const categoryId = service.categoryId || service.category?.id;
    const status = activityAvailabilityLabel(service);
    const key = status ? `activity:${service.id}` : categoryId || service.id;
    const categoryName = categoryId ? categoryNames.get(categoryId) : service.category?.name;
    const name = status ? service.name : categoryName || service.name;
    const group: CategoryGallery = categoryGalleries.get(key) ?? { name, status, services: [] };
    const photos = urls.map(imageUrl => {
      activityPhotoUrls.add(imageUrl);
      const saved = savedPhotos.get(imageUrl);
      return { imageUrl, caption: saved?.caption, isPrimary: cover ? imageUrl === cover : !!saved?.isPrimary };
    });
    group.services.push({ id: service.id, name: service.name, photos });
    categoryGalleries.set(key, group);
  }
  const venuePhotos = images.filter(image => !image.venueServiceId &&
    (image.venueServiceId === null || !activityPhotoUrls.has(image.imageUrl)));
  const serviceIds = new Set(galleryServices.map(service => service.id));
  const otherActivityPhotos = images.filter(image => image.venueServiceId && !serviceIds.has(image.venueServiceId));
  const photoCount = venuePhotos.length + otherActivityPhotos.length + Array.from(categoryGalleries.values())
    .reduce((total, group) => total + group.services.reduce((count, service) => count + service.photos.length, 0), 0);

  // Group answers by their question's categoryId, looked up from allCategories
  const answerGroups: { catId: string; catName: string; catIcon?: string; answers: VenueAnswer[] }[] = [];
  const catIndexMap: Record<string, number> = {};
  (venue.answers ?? []).forEach((ans) => {
    const q = typeof ans.question === 'object' ? (ans.question as any) : null;
    const catId: string = q?.categoryId ?? 'global';
    const cat = allCategories.find((c: any) => c.id === catId);
    const catName: string = q?.category?.name ?? cat?.name ?? 'General Questions';
    const catIcon: string | undefined = q?.category?.icon ?? cat?.icon;
    if (catIndexMap[catId] === undefined) {
      catIndexMap[catId] = answerGroups.length;
      answerGroups.push({ catId, catName, catIcon, answers: [] });
    }
    const group = answerGroups[catIndexMap[catId]];
    const qId = q?.id ?? ans.questionId;
    const existingIdx = qId ? group.answers.findIndex((a: any) => (a.question?.id ?? a.questionId) === qId) : -1;
    if (existingIdx >= 0) {
      group.answers[existingIdx] = ans;
    } else {
      group.answers.push(ans);
    }
  });

  // Availability is { [categoryId]: [{day, slots}] } — keyed by category ID
  const activeCategoryIds = new Set((venue.categories ?? []).map((c) => c.id));
  const liveServiceCategoryIds = new Set(
    (venue.services ?? [])
      .filter((s) => String(s.status ?? '').toLowerCase() !== 'archived' && s.isActive !== false)
      .map((s) => s.categoryId || s.category?.id)
      .filter(Boolean) as string[],
  );
  const hasServiceProjection = (venue.services ?? []).length > 0;
  const availGroups = Object.entries(venue.availability ?? {})
    .filter(([catId, entries]) =>
      entries.length > 0 &&
      activeCategoryIds.has(catId) &&
      (!hasServiceProjection || liveServiceCategoryIds.has(catId)),
    )
    .map(([catId, entries]) => ({
      catId,
      catName: categoryNames.get(catId) ?? catId,
      entries: entries
        .map(entry => ({ ...entry, order: weekdayOrder(entry.day) }))
        .sort((a, b) => a.order - b.order),
    }));
  const editButton = (section: VenueEditSection) => (
    <button type="button" className="btn-secondary ml-auto inline-flex shrink-0 items-center gap-1.5"
      aria-label={`Edit ${sectionTitles[section]}`}
      onClick={() => setVenueEditor(section)}>
      <Pencil size={14} /> Edit
    </button>
  );

  return (
    <div className="space-y-5 max-w-5xl">
      {/* Back + title */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            to="/venues"
            aria-label="Back to venues"
            className="flex h-11 w-11 shrink-0 items-center justify-center text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded-lg"
          >
            <ArrowLeft size={18} />
          </Link>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-bold text-gray-900">{venue.name}</h2>
              <Badge status={venue.status} />
              {!venue.isActive && (
                <span className="text-xs font-medium bg-gray-100 text-gray-500 px-2 py-0.5 rounded-full">
                  Inactive
                </span>
              )}
            </div>
            <p className="text-sm text-gray-500 mt-0.5">
              {venue.city}, {venue.state}
            </p>
          </div>
        </div>

        {/* Action buttons */}
        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:items-center">
          <button
            onClick={() => setDeleteOpen(true)}
            className="flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-2 py-2 text-sm font-medium text-red-700 transition-colors hover:bg-red-100 sm:px-4"
          >
            <Trash2 size={14} /> Delete Venue
          </button>
          {venue.status === 'approved' &&
            (venue.bookingAccept === false || venue.liveReady === false) && (
            <button
              onClick={() => setLiveOpen(true)}
              className="flex min-h-10 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-2 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-700 sm:px-4"
            >
              <Radio size={14} /> Live Venue
            </button>
          )}
          {venue.status === 'approved' && (venue.partner as { status?: string } | undefined)?.status?.toLowerCase() === 'suspended' && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4">
          <p className="text-sm font-semibold text-red-800">
            Partner account is suspended.
          </p>
          <p className="mt-1 text-sm text-red-700">
            Activate the partner before making this venue live.
          </p>
          {partnerId && (
            <button type="button" onClick={() => setPartnerEditorSection('profile')} className="mt-1 text-sm font-medium text-red-800 underline">
              Activate partner
            </button>
          )}
        </div>
      )}

      {venue.status === 'approved' && venue.liveMissing?.length ? (
            <button
              onClick={() => setDetailsEmailOpen(true)}
              className="flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2 py-2 text-sm font-medium text-amber-700 transition-colors hover:bg-amber-100 sm:px-4"
            >
              Request Details
            </button>
          ) : null}
          {venue.status === 'pending' || venue.status === 'draft' ? (
            <>
              <button
                onClick={() => setChangesOpen(true)}
                className="min-h-10 rounded-lg border border-amber-200 bg-amber-50 px-2 py-2 text-sm font-medium text-amber-700 transition-colors hover:bg-amber-100 sm:px-4"
              >
                Request Changes
              </button>
              <button
                onClick={() => setRejectOpen(true)}
                className="min-h-10 rounded-lg border border-red-200 bg-red-50 px-2 py-2 text-sm font-medium text-red-700 transition-colors hover:bg-red-100 sm:px-4"
              >
                Reject
              </button>
              <button
                onClick={() => setApproveOpen(true)}
                disabled={pendingDocuments || approveDocuments.isPending}
                className="disabled:opacity-50 disabled:cursor-not-allowed min-h-10 rounded-lg bg-emerald-600 px-2 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-700 sm:px-4"
              >
                Approve
              </button>
            </>
          ) : venue.status === 'approved' ? (
            <button
              onClick={() => setRejectOpen(true)}
              className="px-4 py-2 text-sm font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 transition-colors"
            >
              Suspend
            </button>
          ) : venue.status === 'rejected' || venue.status === 'suspended' ? (
            <button
              onClick={() => setApproveOpen(true)}
              disabled={pendingDocuments || approveDocuments.isPending}
              className="disabled:opacity-50 disabled:cursor-not-allowed px-4 py-2 text-sm font-medium text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 transition-colors"
            >
              Re-approve
            </button>
          ) : null}
        </div>
      </div>

      {pendingDocuments && venue.status !== 'approved' && (
        <p className="text-sm text-amber-700">Approve the pending documents in <a className="underline" href="#kyc-documents">KYC Documents</a> before approving this venue.</p>
      )}

      {venue.status === 'approved' && (venue.partner as { status?: string } | undefined)?.status?.toLowerCase() === 'suspended' && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4">
          <p className="text-sm font-semibold text-red-800">
            Partner account is suspended.
          </p>
          <p className="mt-1 text-sm text-red-700">
            Activate the partner before making this venue live.
          </p>
          {partnerId && (
            <button type="button" onClick={() => setPartnerEditorSection('profile')} className="mt-1 text-sm font-medium text-red-800 underline">
              Activate partner
            </button>
          )}
        </div>
      )}

      {venue.status === 'approved' && venue.liveMissing?.length ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
          <p className="text-sm font-semibold text-amber-800">
            Complete these details before making the venue live:
          </p>
          <p className="mt-1 text-sm text-amber-700">
            {[...new Set(venue.liveMissing)].join(', ')}
          </p>
          {venue.liveMissing.includes('partner verification') && (
            <div className="mt-2 text-sm text-amber-800">
              <p>
                {(venue.partner as { status?: string } | undefined)?.status?.toLowerCase() === 'suspended'
                  ? 'Partner account is suspended. Activate the partner before making this venue live.'
                  : 'Partner verification is pending. Verify the partner before making this venue live.'}
              </p>
              {partnerId && (
                <button type="button" onClick={() => setPartnerEditorSection('profile')} className="mt-1 font-medium underline">
                  {(venue.partner as { status?: string } | undefined)?.status?.toLowerCase() === 'suspended' ? 'Activate partner' : 'Verify partner'}
                </button>
              )}
            </div>
          )}
          {venue.liveMissing.includes('availability slots') && (
            <p className="mt-2 text-sm text-amber-800">
              Add slots first: availability slots can only be added from the partner side.
            </p>
          )}
          {venue.liveMissing.includes('approved bank account') && (
            <div className="mt-2 text-sm text-amber-800">
              <p>
                {bankAccount?.status === 'under_review'
                  ? 'Bank details are saved and awaiting approval.'
                  : bankAccount?.status === 'rejected'
                    ? 'The bank account was rejected. Correct the details and review the account again.'
                    : 'Complete the bank details and set the account status to Approved after verifying them.'}
              </p>
              {partnerId && (
                <button type="button" onClick={() => setPartnerEditorSection('bank')} className="mt-1 font-medium underline">
                  Edit partner bank details
                </button>
              )}
            </div>
          )}
        </div>
      ) : null}

      {/* Rejection reason banner */}
      {venue.rejectionReason && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4">
          <p className="text-sm font-medium text-red-700">{venue.changesRequested ? 'Changes Requested' : venue.status === 'suspended' ? 'Suspension Reason' : 'Rejection Reason'}</p>
          <p className="text-sm text-red-600 mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{venue.rejectionReason}</p>
        </div>
      )}

      <div className="grid min-w-0 grid-cols-1 xl:grid-cols-3 gap-5">
        {/* Left column — main info */}
        <div className="min-w-0 xl:col-span-2 space-y-5">
          {/* Venue Info */}
          <div className="bg-white rounded-xl border border-gray-100 p-5">
            <h3 className="text-sm font-semibold text-gray-900 mb-4 flex items-center gap-2">
              <Building2 size={16} className="text-gray-400" /> Venue Information
              {editButton('information')}
            </h3>
            <div className="space-y-3">
              <InfoRow label="Description" value={venue.description} />
              <InfoRow label="Address" value={venue.address} />
              {(venue as any).flatBuilding && (
                <InfoRow label="Flat / Building" value={(venue as any).flatBuilding} />
              )}
              <InfoRow
                label="Location"
                value={`${venue.city}, ${venue.state}, ${venue.country}`}
              />
              {venue.zipCode && <InfoRow label="ZIP Code" value={venue.zipCode} />}
              <InfoRow label="Phone" value={venue.phone} />
              {(venue as any).venuePhone && (
                <InfoRow label="Venue Phone" value={(venue as any).venuePhone} />
              )}
              {(venue as any).locationUrl && (
                <div className="detail-row">
                  <span>Location URL</span>
                  <a
                    href={(venue as any).locationUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="min-w-0 text-sm text-primary-600 hover:underline [overflow-wrap:anywhere]"
                  >
                    <Link2 size={12} className="inline mr-1" />{(venue as any).locationUrl}
                  </a>
                </div>
              )}
              <InfoRow label="Opening Time" value={venue.openingTime} />
              <InfoRow label="Closing Time" value={venue.closingTime} />
              {venue.rules && <InfoRow label="Rules" value={venue.rules} />}
              {venue.latitude && (
                <InfoRow
                  label="Coordinates"
                  value={`${venue.latitude}, ${venue.longitude}`}
                />
              )}
            </div>
          </div>

          {/* Availability */}
          {(allCategories.length > 0 || availGroups.length > 0) && (
            <div className="bg-white rounded-xl border border-gray-100 p-5">
              <h3 className="text-sm font-semibold text-gray-900 mb-4 flex items-center gap-2">
                <Calendar size={16} className="text-gray-400" /> Availability Schedule
              </h3>
              <div className="space-y-5">
                {!availGroups.length && <p className="text-sm text-gray-500">No availability configured.</p>}
                {availGroups.map((group) => (
                  <section key={group.catId} aria-label={`${group.catName} availability`}>
                    <h4 className="text-xs font-semibold text-primary-700 bg-primary-50 px-2.5 py-1 rounded-md inline-block mb-2 capitalize">
                      {group.catName}
                    </h4>
                    <div className="space-y-2">
                      {group.entries.map((avail, idx) => {
                        const hours = Array.isArray(avail.slots) ? dayOperatingHours(avail.slots) : null;
                        return (
                          <div key={idx} className="grid grid-cols-[4.5rem_minmax(0,1fr)] sm:grid-cols-[6rem_minmax(0,1fr)] items-start gap-2 sm:gap-3">
                            <span className="text-xs font-medium text-gray-600 capitalize pt-1">
                              {weekdays[avail.order] ?? avail.day}
                            </span>
                            <div className="flex flex-wrap gap-2">
                              {hours ? (
                                <span className="text-xs bg-primary-50 text-primary-700 px-2.5 py-1 rounded-full font-medium">
                                  {hours}
                                </span>
                              ) : (
                                <span className="text-xs text-gray-400">Closed</span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
            </div>
          )}

          {/* Services */}
          {venue.services && venue.services.length > 0 && (
            <div className="bg-white rounded-xl border border-gray-100 p-5">
              <h3 className="text-sm font-semibold text-gray-900 mb-4 flex items-center gap-2">
                <DollarSign size={16} className="text-gray-400" /> Services &amp; Pricing
                {editButton('services')}
              </h3>
              <div className="space-y-3">
                {venue.services.map((svc) => {
                  const status = activityAvailabilityLabel(svc);
                  return (
                    <div
                      key={svc.id}
                      className="p-3 bg-gray-50 rounded-lg"
                    >
                      <div className="flex items-start gap-4">
                        {assetUrl(svc.coverImageUrl ?? svc.imageUrl) && (
                          <img
                            src={assetUrl(svc.coverImageUrl ?? svc.imageUrl)}
                            alt={svc.name}
                            className="w-14 h-14 object-cover rounded-lg shrink-0"
                          />
                        )}
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex min-w-0 flex-wrap items-center gap-2">
                              <p className="font-medium text-gray-900 text-sm">{svc.name}</p>
                              {status && <Badge status={status} />}
                            </div>
                            {svc.pricePerHour != null && (
                              <p className="text-sm font-semibold text-primary-700 shrink-0">
                                ₹{svc.pricePerHour}/hr
                              </p>
                            )}
                          </div>
                          {svc.description && (
                            <p className="text-xs text-gray-500 mt-0.5">{svc.description}</p>
                          )}
                          {((svc.capacity ?? 0) > 0 || (svc.minDuration ?? 0) > 0 || (svc.maxDuration ?? 0) > 0) && (
                            <div className="flex flex-wrap gap-3 mt-1 text-xs text-gray-600">
                              {(svc.capacity ?? 0) > 0 && <span>Capacity: {svc.capacity}</span>}
                              {(svc.minDuration ?? 0) > 0 && <span>Minimum booking duration: {svc.minDuration} min</span>}
                              {(svc.maxDuration ?? 0) > 0 && <span>Maximum booking duration: {svc.maxDuration} min</span>}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Amenities */}
            <div className="bg-white rounded-xl border border-gray-100 p-5">
              <h3 className="text-sm font-semibold text-gray-900 mb-3 flex items-center gap-2">
                <Star size={16} className="text-gray-400" /> Amenities
                {editButton('amenities')}
              </h3>
              {!amenityGroups.size && <p className="text-sm text-gray-500">No amenities configured.</p>}
              <div className="space-y-4">
                {Array.from(amenityGroups, ([key, group]) => (
                  <section key={key} aria-label={`${group.name} amenities`} className="space-y-2">
                    <h4 className="text-sm font-semibold text-gray-900">{group.name}</h4>
                    <div className="flex flex-wrap gap-2">
                      {Array.from(group.amenities, amenity => (
                        <span key={amenity} className="text-xs bg-primary-50 text-primary-700 px-2.5 py-1 rounded-full font-medium">
                          {amenity}
                        </span>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            </div>

          <div className="space-y-4 rounded-xl border border-gray-100 bg-white p-5">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-900">
              <Image size={16} className="text-gray-400" /> Photos ({photoCount})
              {editButton('photos')}
            </h3>
            {!photoCount && <p className="text-sm text-gray-500">No photos uploaded.</p>}
            {Array.from(categoryGalleries.entries(), ([key, group]) => (
              <section key={key} aria-label={`${group.name} photos`} className="space-y-3 rounded-lg border border-gray-100 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-sm font-semibold text-gray-900">{group.name}</h4>
                  {group.status && <Badge status={group.status} />}
                </div>
                {group.services.map(service => (
                  <div key={service.id} className="space-y-2">
                    {(group.services.length > 1 || service.name !== group.name) && (
                      <h5 className="text-sm font-medium text-gray-700">{service.name}</h5>
                    )}
                    <PhotoGrid photos={service.photos} label={service.name} />
                  </div>
                ))}
              </section>
            ))}
            {venuePhotos.length > 0 && (
              <section aria-label="Venue photos" className="space-y-2">
                <h4 className="text-sm font-semibold text-gray-900">Venue photos</h4>
                <PhotoGrid photos={venuePhotos} label="Venue" />
              </section>
            )}
            {otherActivityPhotos.length > 0 && (
              <section aria-label="Other activity photos" className="space-y-2">
                <h4 className="text-sm font-semibold text-gray-900">Other activity photos</h4>
                <PhotoGrid photos={otherActivityPhotos} label="Activity" />
              </section>
            )}
          </div>

          {/* Venue Answers — grouped by category */}
          {answerGroups.length > 0 && (
            <div className="bg-white rounded-xl border border-gray-100 p-5">
              <h3 className="text-sm font-semibold text-gray-900 mb-4 flex items-center gap-2">
                <ClipboardList size={16} className="text-gray-400" /> Q&amp;A Responses
                {editButton('answers')}
              </h3>
              <div className="space-y-5">
                {answerGroups.map((group) => (
                  <div key={group.catId}>
                    {/* Category header — always show so admin knows which category each Q&A belongs to */}
                    <div className="flex items-center gap-2 mb-2.5 pb-2 border-b border-gray-100">
                      <img src={activityLogoUrl(group.catName)} alt="" className="w-7 h-7 object-contain" />
                      <span className="text-xs font-semibold text-gray-700 uppercase tracking-wide">
                        {group.catName}
                      </span>
                      <span className="text-xs text-gray-400 ml-auto">
                        {group.answers.length} answer{group.answers.length !== 1 ? 's' : ''}
                      </span>
                    </div>
                    <div className="space-y-3">
                      {group.answers.map((ans) => {
                        const label = questionLabel(ans);
                        if (!label) return null;
                        return (
                          <div key={ans.id} className="text-sm">
                            <p className="text-gray-500 text-xs">
                              {label}
                            </p>
                            <p className="text-gray-900 mt-0.5">
                              {Array.isArray(ans.answer)
                                ? ans.answer.join(', ')
                                : String(ans.answer)}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right column — partner info */}
        <div className="space-y-5">
          {/* Partner */}
          {partner && (
            <div className="bg-white rounded-xl border border-gray-100 p-5">
              <div className="mb-4">
                <h3 className="text-sm font-semibold text-gray-900 flex items-center gap-2">
                  <User size={16} className="text-gray-400" /> Partner Information
                </h3>
              </div>
              <div className="space-y-2.5">
                <InfoRow label="Name" value={partnerName || 'Profile not completed'} />
                <InfoRow label="Email" value={partner.email?.trim() || 'Not provided'} />
                <InfoRow label="Phone" value={partner.phone} />
                <InfoRow label="Contact Phone" value={partner.contactPhone} />
                <InfoRow label="Business" value={partner.businessName} />
                <InfoRow label="Address" value={partner.businessAddress} />
                <InfoRow label="City / State" value={partner.city && partner.state ? `${partner.city}, ${partner.state}` : (partner.city ?? partner.state ?? null)} />
                <InfoRow label="GST No." value={partner.gstNumber} />
                <InfoRow label="PAN No." value={partner.panNumber} />
                <InfoRow label="Bank Name" value={partner.bankName || bankAccount?.bankName} />
                <InfoRow label="Bank Account" value={partner.bankAccountNumber || bankAccount?.accountNumber} />
                <InfoRow label="IFSC" value={partner.bankIfscCode || bankAccount?.ifscCode} />
                <InfoRow label="Account Holder" value={partner.bankAccountHolderName || bankAccount?.accountHolderName} />
              </div>
              {partnerId && <div className="mt-4 flex justify-end border-t border-gray-100 pt-4">
                <button type="button" onClick={() => setPartnerEditorSection('profile')} className="btn-secondary inline-flex w-full items-center justify-center gap-2 sm:w-auto">
                  <Pencil size={14} /> Edit
                </button>
              </div>}
            </div>
          )}

          {/* KYC Documents — data comes from venue.partner (flat object) */}
          {partner && (
            <div id="kyc-documents" className="scroll-mt-24 bg-white rounded-xl border border-gray-100 p-5">
              <h3 className="text-sm font-semibold text-gray-900 mb-4 flex items-center gap-2">
                <ShieldCheck size={16} className="text-gray-400" /> KYC Documents
                {editButton('legal')}
              </h3>
              <div className="space-y-4">

                {/* ── Aadhar ── */}
                <InfoRow label="Aadhar Name" value={partner.aadhaarName} />
                <InfoRow label="Aadhar No." value={partner.aadhaarNumber} />
                <KycDocImage label="Aadhar Card" src={partner.aadhaarCardUrl} />
                {partner.aadhaarPendingReview && <Badge status="pending" />}

                {/* ── PAN ── */}
                <InfoRow label="PAN No." value={partner.panNumber} />
                <KycDocImage label="PAN Card" src={partner.panCardUrl} />
                {partner.panPendingReview && <Badge status="pending" />}

                {/* ── GST ── */}
                <InfoRow label="GST No." value={partner.gstNumber} />
                <InfoRow label="GST Registered Name" value={partner.gstName} />
                <KycDocImage label="GST Certificate" src={partner.gstinDocUrl} />
                {(partner.gstPendingReview || partner.gstVerificationStatus === 'pending') && <Badge status="pending" />}
                {!partner.gstPendingReview && partner.gstVerificationStatus === 'approved' && <Badge status="approved" />}

                {pendingDocuments && (
                    <div className="flex justify-end border-t border-gray-100 pt-4">
                      <button
                        type="button"
                        className="btn-secondary inline-flex w-full items-center justify-center gap-2 sm:w-auto"
                        disabled={approveDocuments.isPending || isFetching ||
                          (hasPendingLegalDocs && !partner.documentsUpdatedAt) ||
                          (hasPendingGstVerification && !partner.gstVerificationId)}
                        onClick={() =>
                          approveDocuments.mutate({
                            documentsUpdatedAt: hasPendingLegalDocs ? partner.documentsUpdatedAt : null,
                            gstVerificationId: hasPendingGstVerification ? partner.gstVerificationId : null,
                          })
                        }
                      >
                        <ShieldCheck size={16} className="shrink-0" aria-hidden="true" />
                        {approveDocuments.isPending ? 'Approving…' : 'Approve pending documents'}
                      </button>
                    </div>
                )}

              </div>
            </div>
          )}

          
          {/* Bank Details */}
          <div className="bg-white rounded-xl border border-gray-100 p-5">
            <div className="space-y-2 mb-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-gray-900 flex items-center gap-2 whitespace-nowrap">
                  <Landmark size={16} className="text-gray-400 shrink-0" /> Bank Details
                </h3>
                {partnerId && (
                  <button
                    type="button"
                    className="btn-secondary ml-auto inline-flex shrink-0 items-center gap-1.5"
                    aria-label="Edit bank details"
                    onClick={() => setPartnerEditorSection('bank')}
                  >
                    <Pencil size={14} /> Edit
                  </button>
                )}
              </div>
              <div>
                {bankAccount?.status ? (
                  <Badge status={bankAccount.status} />
                ) : (
                  <span className="inline-block text-xs text-amber-700 bg-amber-100 px-2.5 py-0.5 rounded-full font-medium whitespace-nowrap">
                    Not Submitted
                  </span>
                )}
              </div>
            </div>
            {bankAccount ? (
              <div className="space-y-3">
                <div className="space-y-2.5">
                  <InfoRow label="Bank Name" value={bankAccount.bankName || partner?.bankName} />
                  <InfoRow label="Account Holder" value={bankAccount.accountHolderName || partner?.bankAccountHolderName} />
                  <InfoRow label="Account No." value={bankAccount.accountNumber || partner?.bankAccountNumber} />
                  <InfoRow label="IFSC Code" value={bankAccount.ifscCode || partner?.bankIfscCode} />
                  <InfoRow label="Account Type" value={bankAccount.accountType || partner?.bankAccountType} />
                  <InfoRow label="Branch" value={bankAccount.branchName || partner?.bankBranchName} />
                </div>
                {(bankAccount.cancelledChequeUrl || partner?.bankCancelledChequeUrl) && (
                  <div className="pt-2 border-t border-gray-50">
                    <KycDocImage
                      label="Cancelled Cheque"
                      src={bankAccount.cancelledChequeUrl || partner?.bankCancelledChequeUrl}
                    />
                  </div>
                )}
                {bankAccount.id && (
                  <div className="pt-1">
                    <Link
                      to={`/bank-accounts/${bankAccount.id}`}
                      className="text-xs text-primary-600 hover:text-primary-700 font-medium inline-flex items-center gap-1"
                    >
                      View in Bank Approvals &rarr;
                    </Link>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-gray-400">Partner has not submitted bank account details yet.</p>
            )}
          </div>

          {/* Categories (multi-category support) */}
            <div className="bg-white rounded-xl border border-gray-100 p-5">
              <h3 className="text-sm font-semibold text-gray-900 mb-3 flex items-center gap-2">
                <Tag size={16} className="text-gray-400" />
                {allCategories.length > 1 ? `Categories (${allCategories.length})` : 'Category'}
                {editButton('categories')}
              </h3>
              <div className="space-y-2">
                {!allCategories.length && <p className="text-sm text-gray-500">No categories selected.</p>}
                {allCategories.map((cat: any, i: number) => (
                  <div key={cat.id ?? i} className="flex items-start gap-2">
                    <img src={activityLogoUrl(cat.name)} alt="" className="w-7 h-7 object-contain shrink-0" />
                    <div className="min-w-0">
                      <p className="font-medium text-gray-900 text-sm break-words">{cat.name}</p>
                      {cat.description && (
                        <p className="text-xs text-gray-500 break-words">{cat.description}</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

          {/* Timeline */}
          <div className="bg-white rounded-xl border border-gray-100 p-5">
            <h3 className="text-sm font-semibold text-gray-900 mb-3 flex items-center gap-2">
              <Clock size={16} className="text-gray-400" /> Timeline
            </h3>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-gray-400">Submitted</span>
                <span className="text-gray-700">
                  {formatIndiaDate(venue.submittedAt ?? venue.createdAt)}
                </span>
              </div>
              {venue.approvedAt && (
                <div className="flex justify-between">
                  <span className="text-gray-400">Approved</span>
                  <span className="text-gray-700">
                    {formatIndiaDate(venue.approvedAt)}
                  </span>
                </div>
              )}
              {venue.approvedBy && (
                <div className="flex justify-between items-start gap-3">
                  <span className="text-gray-400 shrink-0">Approved By</span>
                  <span className="text-gray-700 min-w-0 text-right break-words">{venue.approvedByName?.trim() || 'Admin'}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-gray-400">Last Updated</span>
                <span className="text-gray-700">
                  {formatIndiaDate(venue.updatedAt)}
                </span>
              </div>
            </div>
          </div>

          {/* Terms & Signature */}
          {((venue as any).termsAccepted || (venue as any).electronicSignature) && (
            <div className="bg-white rounded-xl border border-gray-100 p-5">
              <h3 className="text-sm font-semibold text-gray-900 mb-3 flex items-center gap-2">
                <ShieldCheck size={16} className="text-gray-400" /> Terms &amp; Signature
              </h3>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between items-center">
                  <span className="text-gray-400">Terms Accepted</span>
                  {(venue as any).termsAccepted ? (
                    <span className="flex items-center gap-1 text-emerald-600 font-medium">
                      <CheckSquare size={12} /> Yes
                    </span>
                  ) : (
                    <span className="text-gray-500">No</span>
                  )}
                </div>
                {(venue as any).termsAcceptedAt && (
                  <div className="flex justify-between">
                    <span className="text-gray-400">Accepted At</span>
                    <span className="text-gray-700">
                      {formatIndiaDate((venue as any).termsAcceptedAt)}
                    </span>
                  </div>
                )}
                {(venue as any).electronicSignature && (
                  <div className="flex justify-between">
                    <span className="text-gray-400">E-Signature</span>
                    <span className="text-gray-700 font-mono">
                      {(venue as any).electronicSignature}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Location map link */}
          {venue.latitude && venue.longitude && (
            <a
              href={`https://www.google.com/maps?q=${venue.latitude},${venue.longitude}`}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-2 bg-white rounded-xl border border-gray-100 p-4 text-sm text-primary-600 font-medium hover:bg-primary-50 transition-colors"
            >
              <MapPin size={16} />
              View on Google Maps
            </a>
          )}
        </div>
      </div>

      {/* Modals */}
      {partnerEditorSection && partnerId && <PartnerEditor key={partnerId} id={partnerId}
        section={partnerEditorSection}
        venueDefaults={{
          businessName: venue.name,
          businessAddress: venue.address,
          city: venue.city,
          state: venue.state,
          zipCode: venue.zipCode,
        }}
        onClose={() => setPartnerEditorSection(null)} />}
      {venueEditor && <VenueSectionEditor venue={venue} section={venueEditor} onClose={() => setVenueEditor(null)} />}
      <ApproveModal
        open={approveOpen}
        venueName={venue.name}
        loading={approveMutation.isPending}
        onConfirm={() => approveMutation.mutate()}
        onCancel={() => setApproveOpen(false)}
      />
      <RejectModal
        open={rejectOpen}
        mode={isSuspending ? 'suspend' : 'reject'}
        venueName={venue.name}
        loading={rejectMutation.isPending}
        onConfirm={(reason) => rejectMutation.mutate(reason)}
        onCancel={() => setRejectOpen(false)}
      />
      <RequestChangesModal
        open={changesOpen}
        venueName={venue.name}
        loading={requestChangesMutation.isPending}
        onConfirm={(reason) => requestChangesMutation.mutate(reason)}
        onCancel={() => setChangesOpen(false)}
      />
      <ConfirmDialog
        open={detailsEmailOpen}
        title="Request Partner Details"
        message={`Email the partner with the remaining details required before "${venue.name}" can go live?`}
        confirmLabel="Email Partner"
        variant="warning"
        loading={detailsEmailMutation.isPending}
        onConfirm={() => detailsEmailMutation.mutate()}
        onCancel={() => setDetailsEmailOpen(false)}
      />
      <ConfirmDialog
        open={liveOpen}
        title="Make Venue Live"
        message={`Make "${venue.name}" live? Users will be able to see the venue and book its activities.`}
        confirmLabel="Yes, Make Live"
        variant="warning"
        loading={liveMutation.isPending}
        onConfirm={() => liveMutation.mutate()}
        onCancel={() => setLiveOpen(false)}
      />
      <ConfirmDialog
        open={deleteOpen}
        title="Delete Venue"
        message={`Delete "${venue.name}"? This stops new bookings. Existing bookings stay unchanged and financial history remains available to admins.`}
        confirmLabel="Delete"
        variant="danger"
        loading={deleteMutation.isPending}
        onConfirm={() => deleteMutation.mutate()}
        onCancel={() => setDeleteOpen(false)}
      />
    </div>
  );
};
