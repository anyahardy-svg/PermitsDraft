import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  TextInput,
  StyleSheet,
  Alert,
  ActivityIndicator,
  Modal,
  Platform,
} from 'react-native';
import { WebView } from 'react-native-webview';

import { supabase } from '../supabaseClient';
import {
  getInductionsByBusinessUnit,
  getInductionsForContractor,
  getContractorInductionProgress,
  listContractorsWithIncompleteInductions,
  getInductionProgress,
  startInduction,
  saveInductionAnswers,
  saveInductionProgress,
  completeInduction,
  getForceCompulsoryServiceIds,
} from '../api/inductions';
import { getPDFViewerUrl } from '../api/inductionsPDF';
import { listCompanies, createCompany, searchCompanies } from '../api/companies';
import {
  listContractors,
  listContractorsForKiosk,
  createContractor,
  findExistingContractorForInduction,
  getContractor,
  updateContractor,
} from '../api/contractors';
import {
  syncSiteInductionRecordsFromProgress,
  upsertContractorSiteInductions,
} from '../api/contractorInductions';
import { listBusinessUnits } from '../api/business_units';
import { getSitesByBusinessUnits, listSites } from '../api/sites';
import { listServicesForBusinessUnits } from '../api/services';
import {
  validateInductionAnswers,
  getInductionAnswerValidationMessage,
  getInductionQuestionContainerStyle,
  getInductionOptionStyles,
} from '../utils/inductionAnswerValidation';
import { sanitizePhoneInput, validateContractorPhone, normalizePhoneForSave } from '../utils/contractorPhone';
import { validateContractorFullName } from '../utils/contractorName';
import { showUserAlert } from '../utils/showUserAlert';
import { getNzIsoYearsFrom, getNzYmdYearsFrom } from '../utils/nzDates';
import { scheduleInductionNextReminderAfterCompletion } from '../utils/inductionReminderSchedule';

/**
 * ContractorInductionScreen - Simplified for single inductions table
 * Flow: Info → Inductions List → Video → Questions → Signature → Complete
 */

// Helper function to format name to proper title case (e.g., "JOHN DOE" → "John Doe", "john doe" → "John Doe")
const formatNameToTitleCase = (name) => {
  if (!name) return '';
  return name
    .toLowerCase()
    .split(' ')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
};

const inductionForcedByContractorServices = (induction, contractorServiceIds) => {
  const activeServiceIds = Array.isArray(contractorServiceIds) ? contractorServiceIds : [];
  const forceServiceIds = getForceCompulsoryServiceIds(induction);
  return forceServiceIds.some(serviceId => activeServiceIds.includes(serviceId));
};

// Helper function to extract YouTube video ID and create embed URL
const getYouTubeEmbedUrl = (url) => {
  if (!url) return null;
  
  // Handle various YouTube URL formats
  let videoId = null;
  
  if (url.includes('youtube.com/watch')) {
    const queryString = url.split('?')[1];
    if (queryString) {
      const urlParams = new URLSearchParams(queryString);
      videoId = urlParams.get('v');
    }
  } else if (url.includes('youtu.be/')) {
    videoId = url.split('youtu.be/')[1]?.split('?')[0];
  } else if (url.includes('youtube.com/embed/')) {
    videoId = url.split('youtube.com/embed/')[1]?.split('?')[0];
  } else if (/^[a-zA-Z0-9_-]{11}$/.test(url)) {
    // Assume it's a video ID
    videoId = url;
  }
  
  return videoId ? `https://www.youtube.com/embed/${videoId}?controls=1&modestbranding=1&rel=0` : null;
};

export default function ContractorInductionScreen({
  onComplete,
  onCancel,
  styles,
  initialRoute,
  initialContractorId,
  onSelectInductionType,
  onBackToSelection,
  standalone = false,
  kioskSiteId = null,
  kioskBusinessUnitId = null,
}) {
  const [step, setStep] = useState('info'); // info, inductionsList, inductionBoard, signature, complete
  const [loading, setLoading] = useState(false);
  const [contractorsLoading, setContractorsLoading] = useState(false);
  const [resumeContractorsLoading, setResumeContractorsLoading] = useState(false);
  const [servicesLoading, setServicesLoading] = useState(false);
  const [error, setError] = useState('');
  const [validationErrors, setValidationErrors] = useState({}); // Field-specific errors: { name: 'error message', company: 'error message' }

  // Step 0: Select existing or new contractor
  // initialRoute can be 'new', 'returning', 'resume', 'add-parts', or null
  const getInitialIsNewContractor = () => {
    if (initialRoute === 'new') return true;
    if (initialRoute === 'returning') return 'returning';
    if (initialRoute === 'add-parts') return 'add-parts';
    if (initialRoute === 'resume') return null; // Loaded via handleLoadIncompleteInductions on mount
    return null; // User chooses
  };
  
  const [isNewContractor, setIsNewContractor] = useState(getInitialIsNewContractor()); // null = choosing, true = new, false = existing, 'resume' = resuming saved

  // Only lock site for "add parts at this kiosk" — new/returning contractors choose site(s).
  const isNewContractorInduction =
    standalone || isNewContractor === true || initialRoute === 'new';
  const isKioskSiteLocked =
    Boolean(kioskSiteId) &&
    !isNewContractorInduction &&
    (initialRoute === 'add-parts' || isNewContractor === 'add-parts');

  const [contractors, setContractors] = useState([]);
  const [selectedContractorId, setSelectedContractorId] = useState('');
  const [showContractorDropdown, setShowContractorDropdown] = useState(false);
  
  // Returning Contractor filter state
  const [returningFilterCompanyId, setReturningFilterCompanyId] = useState('');
  const [returningFilterBUId, setReturningFilterBUId] = useState('');
  const [returningFilterSiteId, setReturningFilterSiteId] = useState('');
  const [returningFilterName, setReturningFilterName] = useState('');
  const [showReturningBUDropdown, setShowReturningBUDropdown] = useState(false);
  const [showReturningCompanyDropdown, setShowReturningCompanyDropdown] = useState(false);
  const [showReturningSiteDropdown, setShowReturningSiteDropdown] = useState(false);

  // Resume contractor filter state
  const [resumeFilterName, setResumeFilterName] = useState('');

  // Add Parts to Existing Induction state
  const [addPartsContractorId, setAddPartsContractorId] = useState(''); // Contractor to add parts to
  const [addPartsContractor, setAddPartsContractor] = useState(null); // Full contractor data
  const [existingInductionProgress, setExistingInductionProgress] = useState([]); // Their completed/incomplete inductions
  const [completedInductionIds_AddParts, setCompletedInductionIds_AddParts] = useState([]); // IDs of their completed inductions
  const [newInductionsToAdd, setNewInductionsToAdd] = useState({}); // { inductionId: true/false } for selection
  const [addPartsContractorFilterBUId, setAddPartsContractorFilterBUId] = useState('');
  const [addPartsContractorFilterSiteId, setAddPartsContractorFilterSiteId] = useState('');
  const [addPartsContractorFilterName, setAddPartsContractorFilterName] = useState('');
  const [showAddPartsContractorBUDropdown, setShowAddPartsContractorBUDropdown] = useState(false);
  const [showAddPartsContractorSiteDropdown, setShowAddPartsContractorSiteDropdown] = useState(false);
  const [addPartsFilterBUId, setAddPartsFilterBUId] = useState('');
  const [addPartsFilterSiteId, setAddPartsFilterSiteId] = useState('');
  const [addPartsFilterName, setAddPartsFilterName] = useState('');
  const [showAddPartsBUDropdown, setShowAddPartsBUDropdown] = useState(false);
  const [showAddPartsSiteDropdown, setShowAddPartsSiteDropdown] = useState(false);
  const [allSites, setAllSites] = useState([]);
  const [availableServices, setAvailableServices] = useState([]);

  // Step 1: Contractor Info
  const [contractorInfo, setContractorInfo] = useState({
    id: '', // For existing contractors
    name: '',
    email: '',
    phone: '',
    companyId: '',
    selectedBusinessUnitIds: [],
    selectedSiteIds: [],
    service_ids: [],
  });
  const [companies, setCompanies] = useState([]);
  const [businessUnits, setBusinessUnits] = useState([]);
  const [sites, setSites] = useState([]);
  const [companySearchText, setCompanySearchText] = useState('');
  const [companySearchResults, setCompanySearchResults] = useState([]);
  const [showCompanyDropdown, setShowCompanyDropdown] = useState(false);
  const [showAddCompanyModal, setShowAddCompanyModal] = useState(false);
  const [newCompanyName, setNewCompanyName] = useState('');

  const mergeCompanyIntoList = (company) => {
    if (!company?.id) return;
    setCompanies((prev) => (prev.some((c) => c.id === company.id) ? prev : [...prev, company]));
  };

  const getCompanyFieldDisplayValue = () => {
    if (!contractorInfo.companyId) {
      return companySearchText;
    }
    const fromList = companies.find((c) => c.id === contractorInfo.companyId)?.name;
    const fromResults = companySearchResults.find((c) => c.id === contractorInfo.companyId)?.name;
    return fromList || fromResults || companySearchText;
  };

  const handleSelectSearchCompany = (company) => {
    mergeCompanyIntoList(company);
    setContractorInfo((prev) => ({ ...prev, companyId: company.id }));
    setCompanySearchText(company.name || '');
    setShowCompanyDropdown(false);
    setValidationErrors((prev) => ({ ...prev, company: undefined }));
  };

  /** Web: keep focus on company input so ScrollView tap handling does not swallow the first click. */
  const handleCompanyResultPointerDown = (event) => {
    if (Platform.OS === 'web' && event?.preventDefault) {
      event.preventDefault();
    }
  };

  const handleExitWithContractor = () => {
    if (onComplete) {
      onComplete({
        contractorId: contractorInfo.id || null,
        contractorName: contractorInfo.name || '',
      });
    }
  };

  // Step 2: Inductions List
  const [allInductions, setAllInductions] = useState([]);
  const [compulsoryInductions, setCompulsoryInductions] = useState([]);
  const [optionalInductions, setOptionalInductions] = useState([]);
  const [selectedOptionalIds, setSelectedOptionalIds] = useState([]);
  const [inductionQueue, setInductionQueue] = useState([]); // All selected inductions to complete
  
  // NEW: Board workflow state
  const [completedInductionIds, setCompletedInductionIds] = useState([]); // IDs of completed inductions
  const [selectedInductionId, setSelectedInductionId] = useState(null); // Which induction is open in modal
  const [modalVisible, setModalVisible] = useState(false); // Whether induction modal is open
  const [currentModalInduction, setCurrentModalInduction] = useState(null); // Current induction in modal
  const [modalStep, setModalStep] = useState('video'); // video, questions, complete
  const [modalAnswers, setModalAnswers] = useState({}); // Answers for current modal induction
  const [modalAnswerValidation, setModalAnswerValidation] = useState({ missing: [], incorrect: [] });
  const [showModalAnswerFeedback, setShowModalAnswerFeedback] = useState(false);
  const [revealedQuestionNums, setRevealedQuestionNums] = useState([]);

  const contractorsLoadPromiseRef = useRef(null);
  const allContractorsLoadedRef = useRef(false);

  const loadAllContractors = async () => {
    if (allContractorsLoadedRef.current) {
      return;
    }

    if (contractorsLoadPromiseRef.current) {
      await contractorsLoadPromiseRef.current;
      return;
    }

    setContractorsLoading(true);
    const promise = (kioskSiteId ? listContractorsForKiosk(kioskSiteId) : listContractors())
      .then((data) => {
        const contractorList = Array.isArray(data) ? data : [];
        setContractors(contractorList);
        allContractorsLoadedRef.current = true;
        return contractorList;
      })
      .catch((err) => {
        console.error('Error loading contractors:', err);
        return [];
      })
      .finally(() => {
        setContractorsLoading(false);
        contractorsLoadPromiseRef.current = null;
      });

    contractorsLoadPromiseRef.current = promise;
    await promise;
  };

  // Step 3: Video
  const [videoWatched, setVideoWatched] = useState(false);

  // Step 4: Questions
  const [answers, setAnswers] = useState({});

  // Step 5: Signature
  const [signatureText, setSignatureText] = useState('');

  // Resume dialog state
  const [showResumeDialog, setShowResumeDialog] = useState(false);
  const [pendingResumeChoice, setPendingResumeChoice] = useState(null); // Will be set when resume dialog needs to appear
  const [resumeInductionData, setResumeInductionData] = useState(null); // Data to use when they choose resume
  const [loadSavedAnswersOnOpen, setLoadSavedAnswersOnOpen] = useState(false);

  // ============================================================================
  // HANDLERS FOR ADD PARTS TO EXISTING INDUCTION
  // ============================================================================
  
  const getKioskLockedSiteIds = () => (kioskSiteId ? [kioskSiteId] : []);

  const getEffectiveSelectedSiteIds = (selectedSiteIds = []) => {
    if (isKioskSiteLocked) {
      return getKioskLockedSiteIds();
    }
    return selectedSiteIds || [];
  };

  const mergeSitesWithKioskSite = (siteList = []) => {
    if (!kioskSiteId) {
      return siteList;
    }

    const normalized = Array.isArray(siteList) ? siteList : [];
    if (normalized.some((site) => site.id === kioskSiteId)) {
      return normalized;
    }

    const kioskSite =
      allSites.find((site) => site.id === kioskSiteId) ||
      sites.find((site) => site.id === kioskSiteId) || {
        id: kioskSiteId,
        name: 'This site',
        business_unit_id: kioskBusinessUnitId || null,
      };

    return [...normalized, kioskSite].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  };

  const getApplicableBusinessUnitIds = (contractor) => {
    const contractorBUs = contractor?.business_unit_ids || [];
    if (kioskBusinessUnitId) {
      return Array.from(new Set([...contractorBUs, kioskBusinessUnitId]));
    }
    return contractorBUs;
  };

  /** All BUs/sites to offer when adding induction parts (not limited to contractor’s current sites). */
  const getAddPartsCatalogBusinessUnitIds = (contractor) => {
    const base = getApplicableBusinessUnitIds(contractor);
    const fromSites = (allSites || []).map((site) => site.business_unit_id).filter(Boolean);
    const fromLoadedBUs = (businessUnits || []).map((bu) => bu.id).filter(Boolean);
    return Array.from(new Set([...base, ...fromSites, ...fromLoadedBUs]));
  };

  const loadInductionsForSiteAddParts = async (
    contractor,
    selectedSites,
    selectedBUs,
    { limitToSelectedSites = true } = {},
  ) => {
    const serviceIds = contractor?.service_ids || [];
    let allInductionsData = [];

    for (const buId of selectedBUs) {
      const inductionsForBU = await getInductionsByBusinessUnit(buId, serviceIds);
      if (Array.isArray(inductionsForBU)) {
        allInductionsData = [...allInductionsData, ...inductionsForBU];
      }
    }

    const uniqueInductions = Array.from(new Map(allInductionsData.map(ind => [ind.id, ind])).values());
    const compulsory = [];
    const optional = [];
    const siteIdSet = new Set((selectedSites || []).filter(Boolean));

    uniqueInductions.forEach((ind) => {
      const isSiteSpecific = ind.site_id !== null;
      if (limitToSelectedSites && isSiteSpecific && siteIdSet.size > 0 && !siteIdSet.has(ind.site_id)) {
        return;
      }

      if (ind.is_compulsory || inductionForcedByContractorServices(ind, serviceIds)) {
        compulsory.push(ind);
      } else {
        optional.push(ind);
      }
    });

    const applicableInductions = limitToSelectedSites
      ? uniqueInductions.filter((ind) => {
          if (!ind.site_id) return true;
          return siteIdSet.size === 0 || siteIdSet.has(ind.site_id);
        })
      : uniqueInductions;

    return { uniqueInductions: applicableInductions, compulsory, optional };
  };

  const prepareAddPartsCatalogPickerState = (uniqueInductions, completedIds, { filterSiteId = '' } = {}) => {
    setAllInductions(uniqueInductions);
    setAddPartsFilterBUId(kioskBusinessUnitId || '');
    setAddPartsFilterSiteId(filterSiteId);
    setAddPartsFilterName('');
    const selectionState = {};
    (uniqueInductions || []).forEach((ind) => {
      if (!completedIds.includes(ind.id)) {
        selectionState[ind.id] = false;
      }
    });
    setNewInductionsToAdd(selectionState);
  };

  const getKioskSiteDisplayName = () => {
    if (!kioskSiteId) return 'this site';
    return (
      allSites.find((site) => site.id === kioskSiteId)?.name ||
      sites.find((site) => site.id === kioskSiteId)?.name ||
      'this site'
    );
  };

  const openAddPartsCatalogFromKiosk = () => {
    if (addPartsContractor) {
      setStep('info-add-parts');
      return;
    }
    if (addPartsContractorId) {
      void handleAddPartsContractorSelected(addPartsContractorId);
    }
  };

  const finalizeSiteInductionForContractor = async ({
    contractorId,
    inductedSiteIds,
    businessUnitIds,
  }) => {
    const expiryIso = getNzIsoYearsFrom(new Date(), 1);
    const expiryYmd = getNzYmdYearsFrom(new Date(), 1);

    const existingContractor = await getContractor(contractorId);
    const existingSiteIds = existingContractor?.site_ids || existingContractor?.siteIds || [];
    const updatedSiteIds = Array.from(new Set([...existingSiteIds, ...inductedSiteIds]));

    await updateContractor(contractorId, {
      site_ids: updatedSiteIds,
      business_unit_ids: businessUnitIds,
      induction_expiry: expiryYmd,
    });

    const siteIdToBusinessUnitId = getSiteIdToBusinessUnitId([...sites, ...allSites]);
    await upsertContractorSiteInductions({
      contractorId,
      siteIds: inductedSiteIds,
      siteIdToBusinessUnitId,
      expiresAt: expiryIso,
    });

    await updateContractor(contractorId, {
      induction_next_reminder_at: scheduleInductionNextReminderAfterCompletion({
        completedAt: new Date(),
        induction_expiry: expiryYmd,
      }),
      reported_no_longer_employed_at: null,
    });
  };

  const startKioskAddPartsFlow = async (contractorId) => {
    try {
      setLoading(true);
      const contractor = await getContractor(contractorId);
      const selectedSites = getKioskLockedSiteIds();
      const selectedBUs = getApplicableBusinessUnitIds(contractor);

      await updateContractor(contractorId, {
        business_unit_ids: selectedBUs,
      });

      await syncSiteInductionRecordsFromProgress(contractorId);

      const progressData = await getContractorInductionProgress(contractorId);
      const completedIds = progressData
        .filter((progress) => progress.status === 'completed')
        .map((progress) => progress.induction_id);
      const completedIdSet = new Set(completedIds);

      const catalogBUs = getAddPartsCatalogBusinessUnitIds(contractor);
      const { compulsory, optional } = await loadInductionsForSiteAddParts(
        contractor,
        selectedSites,
        selectedBUs,
        { limitToSelectedSites: true },
      );
      const incompleteCompulsoryAtKioskSite = compulsory.filter((ind) => !completedIdSet.has(ind.id));
      const incompleteOptionalAtKioskSite = optional.filter((ind) => !completedIdSet.has(ind.id));

      const { uniqueInductions: fullCatalog } = await loadInductionsForSiteAddParts(
        contractor,
        selectedSites,
        catalogBUs,
        { limitToSelectedSites: false },
      );

      setAddPartsContractorId(contractorId);
      setAddPartsContractor(contractor);
      setExistingInductionProgress(progressData);
      setCompletedInductionIds_AddParts(completedIds);
      prepareAddPartsCatalogPickerState(fullCatalog, completedIds);

      setContractorInfo({
        id: contractor.id,
        name: contractor.name,
        email: contractor.email,
        phone: contractor.phone || '',
        companyId: contractor.company_id,
        selectedBusinessUnitIds: selectedBUs,
        selectedSiteIds: selectedSites,
        service_ids: contractor.service_ids || [],
      });
      setSelectedContractorId(contractorId);
      setIsNewContractor('add-parts');
      setLoadSavedAnswersOnOpen(false);

      if (incompleteCompulsoryAtKioskSite.length === 0) {
        await finalizeSiteInductionForContractor({
          contractorId,
          inductedSiteIds: selectedSites,
          businessUnitIds: selectedBUs,
        });

        if (incompleteOptionalAtKioskSite.length === 0) {
          setStep('info-add-parts');
          return;
        }
      }

      setCompulsoryInductions(incompleteCompulsoryAtKioskSite);
      setOptionalInductions(incompleteOptionalAtKioskSite);
      setSelectedOptionalIds([]);
      setInductionQueue([]);
      setCompletedInductionIds([]);
      setModalAnswers({});
      setStep('inductionsList');
    } catch (err) {
      console.error('Error starting kiosk add-parts flow:', err);
      Alert.alert('Error', 'Failed to load site induction: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleAddPartsContractorSelected = async (contractorId) => {
    try {
      setLoading(true);
      const contractor = await getContractor(contractorId);
      const selectedSites = isKioskSiteLocked
        ? getKioskLockedSiteIds()
        : (contractor.site_ids || []);
      const catalogBUs = getAddPartsCatalogBusinessUnitIds(contractor);

      setAddPartsContractorId(contractorId);
      setAddPartsContractor(contractor);

      const progressData = await getContractorInductionProgress(contractorId);
      setExistingInductionProgress(progressData);

      const completedIds = progressData
        .filter((progress) => progress.status === 'completed')
        .map((progress) => progress.induction_id);
      setCompletedInductionIds_AddParts(completedIds);

      const { uniqueInductions } = await loadInductionsForSiteAddParts(
        contractor,
        selectedSites,
        catalogBUs,
        { limitToSelectedSites: false },
      );
      prepareAddPartsCatalogPickerState(uniqueInductions, completedIds);

      setStep('info-add-parts');
    } catch (err) {
      console.error('Error loading contractor for add-parts:', err);
      Alert.alert('Error', 'Failed to load contractor');
    } finally {
      setLoading(false);
    }
  };

  const getSiteIdToBusinessUnitId = (siteList = []) => {
    const mapping = {};
    for (const site of siteList) {
      if (site?.id && site?.business_unit_id) {
        mapping[site.id] = site.business_unit_id;
      }
    }
    if (kioskSiteId && kioskBusinessUnitId) {
      mapping[kioskSiteId] = kioskBusinessUnitId;
    }
    return mapping;
  };

  // Load initial data
  useEffect(() => {
    loadCompaniesAndBU();
  }, []);

  useEffect(() => {
    if (!isKioskSiteLocked) {
      return;
    }

    setContractorInfo((prev) => ({
      ...prev,
      selectedSiteIds: getKioskLockedSiteIds(),
      selectedBusinessUnitIds: kioskBusinessUnitId
        ? Array.from(new Set([...(prev.selectedBusinessUnitIds || []), kioskBusinessUnitId]))
        : prev.selectedBusinessUnitIds,
    }));
  }, [kioskSiteId, kioskBusinessUnitId, isKioskSiteLocked]);

  // Handle deep-link routes on mount
  useEffect(() => {
    if (initialRoute === 'returning') {
      setIsNewContractor('returning');
      loadAllContractors();
    } else if (initialRoute === 'resume') {
      handleLoadIncompleteInductions();
    } else if (initialRoute === 'add-parts') {
      setIsNewContractor('add-parts');
      if (!(initialContractorId && kioskSiteId)) {
        loadAllContractors();
      }
    }
  }, []);

  const hasSyncedInitialRouteRef = useRef(false);
  const prevInitialRouteRef = useRef(initialRoute);

  // Sync parent route changes (e.g. browser back/forward) without remounting.
  useEffect(() => {
    if (!hasSyncedInitialRouteRef.current) {
      hasSyncedInitialRouteRef.current = true;
      prevInitialRouteRef.current = initialRoute;
      return;
    }

    if (initialRoute === prevInitialRouteRef.current) {
      return;
    }

    prevInitialRouteRef.current = initialRoute;

    if (initialRoute === null) {
      setIsNewContractor(null);
      setStep('info');
      return;
    }

    if (initialRoute === 'new') {
      setIsNewContractor(true);
      setStep('info');
    } else if (initialRoute === 'returning') {
      setIsNewContractor('returning');
      setStep('info');
    } else if (initialRoute === 'resume') {
      setStep('info');
      handleLoadIncompleteInductions();
    } else if (initialRoute === 'add-parts') {
      setIsNewContractor('add-parts');
      setStep('info');
    }
  }, [initialRoute]);

  // Load sites when business units are selected (for pre-filled returning contractors)
  useEffect(() => {
    const loadSitesForBUs = async () => {
      const selectedBUs = contractorInfo.selectedBusinessUnitIds || [];
      if (selectedBUs.length > 0) {
        try {
          const sitesData = await getSitesByBusinessUnits(selectedBUs);
          setSites(mergeSitesWithKioskSite(sitesData));
          if (isKioskSiteLocked) {
            setContractorInfo((prev) => ({
              ...prev,
              selectedSiteIds: getKioskLockedSiteIds(),
            }));
          }
        } catch (err) {
          console.error('Failed to load sites:', err);
        }
      } else {
        setSites(isKioskSiteLocked ? mergeSitesWithKioskSite([]) : []);
      }
    };
    
    loadSitesForBUs();
  }, [contractorInfo.selectedBusinessUnitIds, isKioskSiteLocked, kioskSiteId, allSites]);

  const loadCompaniesAndBU = async () => {
    try {
      const [companiesResult, buResult, , sitesResult] = await Promise.allSettled([
        listCompanies().catch((err) => {
          console.warn('Induction optional company preload failed (search still works):', err?.message || err);
          return [];
        }),
        listBusinessUnits(),
        loadAllContractors(),
        listSites(),
      ]);

      const companiesData =
        companiesResult.status === 'fulfilled' && Array.isArray(companiesResult.value)
          ? companiesResult.value
          : [];
      const buData = buResult.status === 'fulfilled' ? buResult.value : [];
      const sitesData = sitesResult.status === 'fulfilled' ? sitesResult.value : [];
      if (buResult.status === 'rejected') {
        console.error('Failed to load business units for induction:', buResult.reason);
      }
      if (sitesResult.status === 'rejected') {
        console.error('Failed to load sites for induction:', sitesResult.reason);
      }

      setCompanies(Array.isArray(companiesData) ? companiesData : []);
      setBusinessUnits(Array.isArray(buData) ? buData : []);
      setAllSites(Array.isArray(sitesData) ? sitesData : []);

      if (buResult.status === 'rejected') {
        setError('Failed to load data');
      } else {
        setError(null);
      }
    } catch (err) {
      setError('Failed to load data');
    }
  };

  useEffect(() => {
    let cancelled = false;

    const runSearch = async () => {
      const query = companySearchText.trim();
      if (!query) {
        setCompanySearchResults(companies.slice(0, 50));
        return;
      }

      try {
        const results = await searchCompanies(query, { limit: 50 });
        if (!cancelled) {
          setCompanySearchResults(results);
        }
      } catch (searchError) {
        if (!cancelled) {
          setCompanySearchResults(
            companies
              .filter((company) => company.name.toLowerCase().includes(companySearchText.toLowerCase()))
              .slice(0, 50)
          );
        }
      }
    };

    if (showCompanyDropdown) {
      runSearch();
    }

    return () => {
      cancelled = true;
    };
  }, [companySearchText, companies, showCompanyDropdown]);

  const getSitesForBUFilter = (businessUnitId) => {
    if (!businessUnitId) return allSites;
    return allSites.filter(site => site.business_unit_id === businessUnitId);
  };

  const matchesContractorFilters = (contractor, { buId, companyId, siteId, nameQuery }) => {
    const normalizedName = (nameQuery || '').trim().toLowerCase();
    const matchesCompany = !companyId || contractor.company_id === companyId;
    const matchesBU = !buId || (contractor.business_unit_ids && contractor.business_unit_ids.includes(buId));
    const matchesSite = !siteId || (contractor.site_ids && contractor.site_ids.includes(siteId));
    const matchesName = !normalizedName
      || contractor.name?.toLowerCase().includes(normalizedName)
      || contractor.email?.toLowerCase().includes(normalizedName);
    return matchesCompany && matchesBU && matchesSite && matchesName;
  };

  const getContractorCompanyDisplayName = (contractor) => {
    if (!contractor) return '';
    const fromRow = contractor.companyName || contractor.company_name;
    if (fromRow) return fromRow;
    const companyId = contractor.companyId || contractor.company_id;
    if (!companyId) return '';
    return companies.find((c) => c.id === companyId)?.name || '';
  };

  const matchesInductionFilters = (induction, { buId, siteId, nameQuery }) => {
    const normalizedName = (nameQuery || '').trim().toLowerCase();
    const matchesBU = !buId || (induction.business_unit_ids && induction.business_unit_ids.includes(buId));
    const matchesSite = !siteId || !induction.site_id || induction.site_id === siteId;
    let matchesName = !normalizedName || induction.induction_name?.toLowerCase().includes(normalizedName);
    if (normalizedName && !matchesName && induction.site_id) {
      const siteLabel = allSites.find((site) => site.id === induction.site_id)?.name || '';
      if (siteLabel.toLowerCase().includes(normalizedName)) {
        matchesName = true;
      }
    }
    return matchesBU && matchesSite && matchesName;
  };

  // Helper: Render standardized header with screen context
  const renderHeader = (screenName, onBack, backText = '←') => {
    return (
      <View style={{ backgroundColor: '#3B82F6', paddingVertical: 16, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <TouchableOpacity onPress={onBack} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ fontSize: 24, color: 'white', fontWeight: '600' }}>{backText}</Text>
        </TouchableOpacity>
        <Text style={{ fontSize: 18, fontWeight: '700', color: 'white', flex: 1, textAlign: 'center' }}>
          {screenName}
        </Text>
        <View style={{ width: 40 }} />
      </View>
    );
  };

  const renderResumeDialog = () => (
    <Modal
      visible={showResumeDialog}
      transparent={true}
      animationType="fade"
      onRequestClose={() => setShowResumeDialog(false)}
    >
      <View style={{
        flex: 1,
        backgroundColor: 'rgba(0, 0, 0, 0.5)',
        justifyContent: 'center',
        alignItems: 'center',
        padding: 16,
      }}>
        <View style={{
          backgroundColor: 'white',
          borderRadius: 12,
          padding: 24,
          width: '100%',
          maxWidth: 400,
          shadowColor: '#000',
          shadowOffset: { width: 0, height: 2 },
          shadowOpacity: 0.25,
          shadowRadius: 3.84,
          elevation: 5,
        }}>
          <Text style={{
            fontSize: 18,
            fontWeight: '700',
            color: '#1F2937',
            marginBottom: 12,
          }}>
            Resume Inductions?
          </Text>

          <Text style={{
            fontSize: 14,
            color: '#6B7280',
            marginBottom: 24,
            lineHeight: 20,
          }}>
            You have {resumeInductionData ? resumeInductionData.inProgressCount || 0 : 0} induction(s) in progress. Do you want to resume where you left off?
          </Text>

          <View style={{ gap: 12, flexDirection: 'row' }}>
            <TouchableOpacity
              style={{
                flex: 1,
                paddingVertical: 12,
                paddingHorizontal: 16,
                borderRadius: 8,
                backgroundColor: '#F3F4F6',
                alignItems: 'center',
              }}
              onPress={() => {
                setShowResumeDialog(false);
                setLoadSavedAnswersOnOpen(false);
                setCompletedInductionIds([]);
                setStep('inductionsList');
              }}
            >
              <Text style={{ color: '#374151', fontSize: 14, fontWeight: '600' }}>
                Start Over
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={{
                flex: 1,
                paddingVertical: 12,
                paddingHorizontal: 16,
                borderRadius: 8,
                backgroundColor: '#3B82F6',
                alignItems: 'center',
              }}
              onPress={() => {
                setShowResumeDialog(false);
                setLoadSavedAnswersOnOpen(true);
                if (resumeInductionData?.completedIds) {
                  setCompletedInductionIds(resumeInductionData.completedIds);
                }
                if (resumeInductionData?.resumeQueue) {
                  setInductionQueue(resumeInductionData.resumeQueue);
                }
                setStep('inductionBoard');
              }}
            >
              <Text style={{ color: 'white', fontSize: 14, fontWeight: '600' }}>
                Resume
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );

  const handleAddCompany = async () => {
    if (!newCompanyName.trim()) {
      Alert.alert('Error', 'Please enter a company name');
      return;
    }

    setLoading(true);
    try {
      const newCompany = await createCompany({
        name: newCompanyName,
        is_manually_created: true,
      });
      mergeCompanyIntoList(newCompany);
      setContractorInfo((prev) => ({ ...prev, companyId: newCompany.id }));
      setShowAddCompanyModal(false);
      setNewCompanyName('');
      setCompanySearchText(newCompany.name || '');
      setShowCompanyDropdown(false);
      Alert.alert('Success', 'Company added successfully');
    } catch (err) {
      Alert.alert('Error', 'Failed to add company');
    } finally {
      setLoading(false);
    }
  };

  const handleSelectExistingContractor = async (contractorId) => {
    try {
      setLoading(true);
      const contractor = await getContractor(contractorId);
      setContractorInfo({
        id: contractor.id,
        name: contractor.name,
        email: contractor.email,
        phone: contractor.phone || '',
        companyId: contractor.company_id,
        selectedBusinessUnitIds: kioskBusinessUnitId
          ? Array.from(new Set([...(contractor.business_unit_ids || []), kioskBusinessUnitId]))
          : (contractor.business_unit_ids || []),
        selectedSiteIds: isKioskSiteLocked ? getKioskLockedSiteIds() : (contractor.site_ids || []),
        service_ids: contractor.service_ids || [],
      });
      setSelectedContractorId(contractorId);
      setShowContractorDropdown(false);
      setLoadSavedAnswersOnOpen(false);
      
      // Show their info screen so they can review/update details before inductions
      // For returning contractors, show info screen first
      setStep('info');
      setIsNewContractor(false); // Mark as existing contractor
    } catch (err) {
      Alert.alert('Error', 'Failed to load contractor');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (
      initialContractorId &&
      contractors.length > 0 &&
      !selectedContractorId &&
      (initialRoute === 'returning' || initialRoute === 'resume')
    ) {
      handleSelectExistingContractor(initialContractorId);
    }
  }, [initialContractorId, contractors.length, selectedContractorId, initialRoute]);

  useEffect(() => {
    if (initialContractorId && initialRoute === 'add-parts' && !addPartsContractorId) {
      if (isKioskSiteLocked) {
        startKioskAddPartsFlow(initialContractorId);
      } else {
        handleAddPartsContractorSelected(initialContractorId);
      }
    }
  }, [initialContractorId, initialRoute, addPartsContractorId, isKioskSiteLocked]);

  const handleNewContractor = () => {
    setIsNewContractor(true);
    setLoadSavedAnswersOnOpen(false);
    setContractorInfo({
      id: '',
      name: '',
      email: '',
      phone: '',
      companyId: '',
      selectedBusinessUnitIds: [],
      selectedSiteIds: [],
      service_ids: [],
    });
  };

  const resetToInductionTypeChooser = () => {
    setIsNewContractor(null);
    setStep('info');
    setShowCompanyDropdown(false);
    setCompanySearchText('');
    setValidationErrors({});
    setLoadSavedAnswersOnOpen(false);
    setContractorInfo({
      id: '',
      name: '',
      email: '',
      phone: '',
      companyId: '',
      selectedBusinessUnitIds: [],
      selectedSiteIds: [],
      service_ids: [],
    });
    if (onBackToSelection) {
      onBackToSelection();
    }
  };

  const handleLoadIncompleteInductions = async () => {
    setResumeFilterName('');
    setIsNewContractor('choose-contractor-for-resume');

    try {
      setResumeContractorsLoading(true);
      allContractorsLoadedRef.current = false;

      const contractorsWithIncomplete = await listContractorsWithIncompleteInductions();

      if (contractorsWithIncomplete.length === 0) {
        Alert.alert('No Saved Inductions', 'No contractors have incomplete inductions to resume.');
        setIsNewContractor(null);
        return;
      }

      setContractors(contractorsWithIncomplete);
    } catch (err) {
      Alert.alert('Error', 'Failed to load contractors: ' + err.message);
      console.error(err);
      setIsNewContractor(null);
    } finally {
      setResumeContractorsLoading(false);
    }
  };

  const handleResumeContractorSelected = async (contractorId) => {
    try {
      setLoading(true);
      // Get the contractor details
      const contractor = await getContractor(contractorId);
      
      // Load their business units and sites from previous work
      const contractorBUs = contractor.business_unit_ids || [];
      let contractorSites = [];
      if (contractorBUs.length > 0 && contractor.site_ids) {
        contractorSites = contractor.site_ids || [];
      }
      
      setContractorInfo({
        id: contractor.id,
        name: contractor.name,
        email: contractor.email,
        phone: contractor.phone || '',
        companyId: contractor.company_id,
        selectedBusinessUnitIds: contractorBUs,
        selectedSiteIds: contractorSites,
        service_ids: contractor.service_ids || [],
      });
      setSelectedContractorId(contractorId);
      
      // Load their progress to see what's completed vs in_progress
      const progressData = await getContractorInductionProgress(contractorId);
      
      if (progressData.length === 0) {
        Alert.alert('No Inductions', `${contractor.name} has no inductions to resume.`);
        setIsNewContractor(null);
      } else {
        // Get the unique induction IDs they're assigned to
        const assignedInductionIds = [...new Set(progressData.map(p => p.induction_id))];
        console.log('🔍 Contractor assigned inductions:', assignedInductionIds.length);
        
        // Load the induction details for each assigned induction
        const inductionPromises = assignedInductionIds.map(indId => 
          supabase.from('inductions').select('*').eq('id', indId).single()
        );
        const inductionResults = await Promise.all(inductionPromises);
        const assignedInductions = inductionResults
          .filter(result => !result.error)
          .map(result => result.data);
        
        console.log('📚 Loaded induction details:', assignedInductions.length);
        
        // Track completed inductions
        const completedIds = progressData
          .filter(p => p.status === 'completed')
          .map(p => p.induction_id);
        
        // Set up the board with ONLY assigned inductions
        setInductionQueue(assignedInductions);
        setCompletedInductionIds(completedIds);
        setModalAnswers({});
        setLoadSavedAnswersOnOpen(true);
        setStep('inductionBoard');
        setIsNewContractor(null);
      }
    } catch (err) {
      Alert.alert('Error', 'Failed to load contractor');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleResumeInduction = async (induction) => {
    // This now works just like handleOpenInduction for new contractors
    // The board is already set up from handleResumeContractorSelected
    try {
      setLoading(true);
      
      // Load the progress record to get saved answers
      const progressData = await getContractorInductionProgress(contractorInfo.id);
      const progressRecord = progressData.find(p => p.induction_id === induction.id);
      const savedAnswers = progressRecord?.answers || {};
      
      // Start (or resume) the induction in the database if not already started
      await startInduction(contractorInfo.id, induction.id);
      
      setCurrentModalInduction(induction);
      setSelectedInductionId(induction.id);
      setModalStep('video');
      setModalAnswers(savedAnswers);
      setModalVisible(true);
    } catch (error) {
      Alert.alert('Error', 'Failed to load induction: ' + error.message);
    } finally {
      setLoading(false);
    }
  };

  const handleBusinessUnitChange = async (buId) => {
    const currentBUs = contractorInfo.selectedBusinessUnitIds || [];
    const newSelectedBUs = currentBUs.includes(buId)
      ? currentBUs.filter(id => id !== buId)
      : [...currentBUs, buId];

    setContractorInfo({
      ...contractorInfo,
      selectedBusinessUnitIds: newSelectedBUs,
      selectedSiteIds: isKioskSiteLocked ? getKioskLockedSiteIds() : [],
      service_ids: [],
    });
    
    // Load sites for all selected business units
    if (newSelectedBUs.length > 0) {
      try {
        const sitesData = await getSitesByBusinessUnits(newSelectedBUs);
        setSites(mergeSitesWithKioskSite(sitesData));
      } catch (err) {
        console.error('Failed to load sites:', err);
      }
    } else {
      setSites(isKioskSiteLocked ? mergeSitesWithKioskSite([]) : []);
    }
  };

  const toggleSiteSelection = (siteId) => {
    if (isKioskSiteLocked) {
      return;
    }

    setContractorInfo(prev => ({
      ...prev,
      selectedSiteIds: (prev.selectedSiteIds || []).includes(siteId)
        ? (prev.selectedSiteIds || []).filter(id => id !== siteId)
        : [...(prev.selectedSiteIds || []), siteId]
    }));
  };

  const loadServicesForBusinessUnits = async (buIds) => {
    const applicableServices = await listServicesForBusinessUnits(buIds);
    return applicableServices.sort((a, b) => {
      const aIsGeneral = a.name?.toLowerCase() === 'general';
      const bIsGeneral = b.name?.toLowerCase() === 'general';
      if (aIsGeneral && !bIsGeneral) return -1;
      if (!aIsGeneral && bIsGeneral) return 1;
      return (a.name || '').localeCompare(b.name || '');
    });
  };

  const toggleServiceSelection = (serviceId) => {
    setContractorInfo(prev => {
      const currentIds = prev.service_ids || [];
      const updatedIds = currentIds.includes(serviceId)
        ? currentIds.filter(id => id !== serviceId)
        : [...currentIds, serviceId];
      return { ...prev, service_ids: updatedIds };
    });
    setValidationErrors(prev => ({ ...prev, services: undefined }));
  };

  const getPreviouslySelectedOptionalIds = (optionalInductionList, existingProgress) => {
    if (!existingProgress?.length) {
      return [];
    }

    const previousInductionIds = new Set(
      existingProgress
        .filter(progress => progress.status === 'completed' || progress.status === 'in_progress')
        .map(progress => progress.induction_id)
    );

    return optionalInductionList
      .filter(induction => previousInductionIds.has(induction.id))
      .map(induction => induction.id);
  };

  const loadInductionsForContractor = async (contractorId, selectedBUs, selectedSites, contractorServiceIds) => {
    let allInductionsData = [];

    for (const buId of selectedBUs) {
      const inductionsForBU = await getInductionsByBusinessUnit(buId, contractorServiceIds);
      console.log('📚 Got inductions for BU', buId, 'with services:', contractorServiceIds, ':', inductionsForBU?.length || 0);
      if (Array.isArray(inductionsForBU)) {
        allInductionsData = [...allInductionsData, ...inductionsForBU];
      }
    }

    console.log('📊 Total inductions loaded:', allInductionsData.length);

    const uniqueInductions = Array.from(new Map(allInductionsData.map(ind => [ind.id, ind])).values());

    const compulsory = [];
    const optional = [];

    uniqueInductions.forEach(ind => {
      const isSiteSpecific = ind.site_id !== null;
      const isApplicableToSelectedSites = !isSiteSpecific || selectedSites.includes(ind.site_id);

      const statusStr = isSiteSpecific ? `(site-specific: ${ind.site_id}, selected: ${selectedSites.join(',')})` : '(applies to all sites)';
      console.log(`   Induction: "${ind.induction_name}" ${statusStr} → ${isApplicableToSelectedSites ? '✅ SHOWN' : '❌ FILTERED OUT'}`);

      if (ind.is_compulsory && isApplicableToSelectedSites) {
        compulsory.push(ind);
      } else if (!ind.is_compulsory && isApplicableToSelectedSites) {
        optional.push(ind);
      }
    });

    const serviceTriggeredCompulsory = optional.filter(ind =>
      inductionForcedByContractorServices(ind, contractorServiceIds)
    );

    if (serviceTriggeredCompulsory.length > 0) {
      serviceTriggeredCompulsory.forEach(ind => {
        console.log(`🔗 Service-triggered compulsory: "${ind.induction_name}" is now compulsory due to contractor's service selection`);
      });
      compulsory.push(...serviceTriggeredCompulsory);

      const serviceTriggeredIds = new Set(serviceTriggeredCompulsory.map(ind => ind.id));
      const remainingOptional = optional.filter(ind => !serviceTriggeredIds.has(ind.id));
      optional.length = 0;
      optional.push(...remainingOptional);
    }

    console.log('📋 Separated: Compulsory:', compulsory.length, 'Optional:', optional.length);
    console.log('   Total loaded:', uniqueInductions.length, '| After filtering:', compulsory.length + optional.length, '| Filtered out:', uniqueInductions.length - (compulsory.length + optional.length));

    setCompulsoryInductions(compulsory);
    setOptionalInductions(optional);
    setAllInductions(uniqueInductions);

    const existingProgress = await getContractorInductionProgress(contractorId);
    console.log('🔍 Existing progress records:', existingProgress?.length || 0);

    if (!isNewContractor && existingProgress?.length > 0) {
      const preSelectedOptionals = getPreviouslySelectedOptionalIds(optional, existingProgress);
      console.log('✅ Returning contractor redo — pre-selecting', preSelectedOptionals.length, 'previously selected optional inductions');
      setSelectedOptionalIds(preSelectedOptionals);
    } else {
      setSelectedOptionalIds([]);
    }

    return true;
  };

  const handleInfoContinue = async () => {
    console.log('✅ BUTTON CLICKED - handleInfoContinue called');
    console.log('📋 Contractor Info:', { name: contractorInfo.name, email: contractorInfo.email, buIds: contractorInfo.selectedBusinessUnitIds, isNew: isNewContractor });
    
    // Clear previous errors
    const newValidationErrors = {};
    
    const fullNameError = validateContractorFullName(contractorInfo.name);
    if (fullNameError) {
      newValidationErrors.name = `⚠️ ${fullNameError}`;
    }

    const phoneError = validateContractorPhone(contractorInfo.phone);
    if (phoneError) {
      newValidationErrors.phone = `⚠️ ${phoneError}`;
    }
    
    // Validate email
    if (!contractorInfo.email?.trim()) {
      newValidationErrors.email = '⚠️ Email is required';
    } else if (!contractorInfo.email.includes('@')) {
      newValidationErrors.email = '⚠️ Please enter a valid email';
    }
    
    // Validate company
    if (!contractorInfo.companyId) {
      newValidationErrors.company = '⚠️ Company is required - search for one or create a new one';
    }
    
    // Validate business units
    const selectedBUs = contractorInfo.selectedBusinessUnitIds || [];
    if (selectedBUs.length === 0) {
      newValidationErrors.businessUnits = '⚠️ Please select at least one business unit';
    }

    const selectedSites = getEffectiveSelectedSiteIds(contractorInfo.selectedSiteIds);
    if (sites.length > 0 && selectedSites.length === 0) {
      newValidationErrors.sites = '⚠️ Please select the site or sites this induction applies to';
    }
    
    // If there are errors, show them and return
    if (Object.keys(newValidationErrors).length > 0) {
      setValidationErrors(newValidationErrors);
      Alert.alert('Missing Information', 'Please check the highlighted fields below');
      return;
    }
    
    // Clear errors if we get here
    setValidationErrors({});

    try {
      console.log('🚀 Continuing to service selection for BUs:', selectedBUs);
      setLoading(true);
      
      let contractorId = contractorInfo.id;
      let justCreatedNewContractor = false;
      const formattedName = formatNameToTitleCase(contractorInfo.name);
      const phoneToSave = normalizePhoneForSave(contractorInfo.phone);

      if (isNewContractor && !contractorId) {
        const duplicate = await findExistingContractorForInduction({
          companyId: contractorInfo.companyId,
          email: contractorInfo.email,
          name: formattedName,
        });

        if (duplicate?.id) {
          setLoading(false);
          showUserAlert(
            'Profile already exists',
            `We already have "${duplicate.name}" at this company with the same name and email. You cannot create another profile here.\n\n• Still doing an induction? Choose "Resume saved induction"\n• Induction expired or need a full redo? Choose "Returning contractor"\n• Valid induction but need Hot Work or another site? Choose "Add parts"`,
            [{ text: 'Back to induction options', onPress: resetToInductionTypeChooser }],
          );
          return;
        } else {
          console.log('📝 Creating new contractor...');
          const newContractor = await createContractor({
            name: formattedName,
            email: contractorInfo.email,
            phone: phoneToSave,
            company_id: contractorInfo.companyId,
            business_unit_ids: selectedBUs,
            site_ids: selectedSites,
            service_ids: [],
          });
          if (!newContractor?.id) {
            throw new Error('Failed to create contractor record');
          }
          contractorId = newContractor.id;
          justCreatedNewContractor = true;
          setContractorInfo((prev) => ({ ...prev, id: contractorId, name: formattedName }));
          console.log('✅ Contractor created:', contractorId);
        }
      }

      if (contractorId && !justCreatedNewContractor) {
        console.log('♻️ Updating existing contractor:', contractorId);
        await updateContractor(contractorId, {
          name: formattedName,
          email: contractorInfo.email,
          phone: phoneToSave,
          company_id: contractorInfo.companyId,
          business_unit_ids: selectedBUs,
          site_ids: selectedSites,
        });
      }

      if (!contractorId) {
        throw new Error('Contractor record not found. Please go back and select your profile again.');
      }

      setLoading(false);
      setStep('selectServices');
      setServicesLoading(true);

      const servicesData = await loadServicesForBusinessUnits(selectedBUs);
      setAvailableServices(servicesData);

      const validServiceIds = new Set(servicesData.map(service => service.id));
      const currentServiceIds = (contractorInfo.service_ids || []).filter(id => validServiceIds.has(id));
      setContractorInfo(prev => ({ ...prev, id: contractorId, service_ids: currentServiceIds }));

      console.log('✅ Ready to select services');
      setServicesLoading(false);
      
    } catch (err) {
      console.error('❌ ERROR in handleInfoContinue:', err);
      setLoading(false);
      setServicesLoading(false);
      showUserAlert('Error', 'Failed to continue: ' + err.message);
    }
  };

  const handleServicesContinue = async () => {
    const selectedServiceIds = contractorInfo.service_ids || [];
    if (selectedServiceIds.length === 0) {
      setValidationErrors(prev => ({ ...prev, services: '⚠️ Please select at least one service' }));
      Alert.alert('Missing Information', 'Please select at least one service you will provide on site');
      return;
    }

    setValidationErrors(prev => ({ ...prev, services: undefined }));

    const selectedBUs = contractorInfo.selectedBusinessUnitIds || [];
    const selectedSites = contractorInfo.selectedSiteIds || [];
    const contractorId = contractorInfo.id;

    if (!contractorId) {
      Alert.alert('Error', 'Contractor record not found. Please go back and try again.');
      return;
    }

    try {
      setLoading(true);

      await updateContractor(contractorId, { service_ids: selectedServiceIds });
      setContractorInfo(prev => ({ ...prev, service_ids: selectedServiceIds }));

      const shouldContinue = await loadInductionsForContractor(
        contractorId,
        selectedBUs,
        selectedSites,
        selectedServiceIds
      );

      if (shouldContinue) {
        console.log('✅ Ready to continue to inductions list');
        setStep('inductionsList');
      }
    } catch (err) {
      console.error('❌ ERROR in handleServicesContinue:', err);
      Alert.alert('Error', 'Failed to load inductions: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  const toggleInductionSelection = (inductionId) => {
    setSelectedOptionalIds(prev =>
      prev.includes(inductionId)
        ? prev.filter(id => id !== inductionId)
        : [...prev, inductionId]
    );
  };

  const handleStartInductions = async () => {
    if (compulsoryInductions.length === 0 && selectedOptionalIds.length === 0) {
      if (isNewContractor === 'add-parts') {
        if (!contractorInfo.id) {
          Alert.alert('Error', 'Contractor record not found. Please go back and complete your details.');
          return;
        }

        setLoading(true);
        try {
          await finalizeSiteInductionForContractor({
            contractorId: contractorInfo.id,
            inductedSiteIds: isKioskSiteLocked
              ? getKioskLockedSiteIds()
              : Array.from(new Set([...(contractorInfo.selectedSiteIds || [])])),
            businessUnitIds: contractorInfo.selectedBusinessUnitIds || [],
          });
          Alert.alert(
            'Site induction complete',
            'No additional induction sections are required for this site.',
            [{ text: 'OK', onPress: () => handleExitWithContractor() }]
          );
        } catch (err) {
          Alert.alert('Error', 'Failed to complete site induction: ' + err.message);
        } finally {
          setLoading(false);
        }
        return;
      }

      Alert.alert('Error', 'Please select at least one induction');
      return;
    }

    if (!contractorInfo.id) {
      Alert.alert('Error', 'Contractor record not found. Please go back and complete your details.');
      return;
    }

    setLoadSavedAnswersOnOpen(false);
    setLoading(true);
    try {
      const isRedo = isNewContractor === false;
      // Build queue: company-wide inductions first (site_id = null), then site-specific (site_id != null)
      const selectedOptional = optionalInductions.filter(ind => selectedOptionalIds.includes(ind.id));
      const allInductions = [...compulsoryInductions, ...selectedOptional];
      
      // Sort so company-wide (site_id = null) come first, then site-specific (site_id != null)
      const sortedQueue = allInductions.sort((a, b) => {
        const aIsCompanyWide = a.site_id === null ? 0 : 1;
        const bIsCompanyWide = b.site_id === null ? 0 : 1;
        return aIsCompanyWide - bIsCompanyWide;
      });
      
      // Create progress records for ALL inductions upfront
      // Use Promise.allSettled to continue even if some fail (unlikely to happen)
      const promises = sortedQueue.map(induction => 
        startInduction(contractorInfo.id, induction.id, { redo: isRedo }).catch(err => {
          console.error('Error starting induction', induction.id, ':', err);
          return null; // Continue anyway
        })
      );
      
      await Promise.all(promises);
      
      setInductionQueue(sortedQueue);
      setCompletedInductionIds([]); // Reset completed
      setModalAnswers({}); // Reset modal answers
      
      // Go to board view instead of sequential
      setStep('inductionBoard');
    } catch (err) {
      Alert.alert('Error', 'Failed to start inductions: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (modalAnswerValidation.missing.length > 0 || modalAnswerValidation.incorrect.length > 0) {
      setModalAnswerValidation({ missing: [], incorrect: [] });
    }
  }, [modalAnswers]);

  const checkInductionAnswers = (induction, currentAnswers, { showInlineErrors = false } = {}) => {
    const validationResult = validateInductionAnswers(induction, currentAnswers);

    if (!validationResult.valid) {
      if (showInlineErrors) {
        setModalAnswerValidation({
          missing: validationResult.missing,
          incorrect: validationResult.incorrect,
        });
        setShowModalAnswerFeedback(true);
        setRevealedQuestionNums([
          ...new Set([...validationResult.missing, ...validationResult.incorrect]),
        ]);
      }
      Alert.alert('Please try again', getInductionAnswerValidationMessage(validationResult));
      return false;
    }

    if (showInlineErrors) {
      setModalAnswerValidation({ missing: [], incorrect: [] });
      setShowModalAnswerFeedback(false);
      setRevealedQuestionNums([]);
    }

    return true;
  };

  const getQuestionValidationFeedback = (questionNum, validation) => {
    if (validation.missing.includes(questionNum)) {
      return 'Please answer this question.';
    }
    if (validation.incorrect.includes(questionNum)) {
      return 'Incorrect answer. Please review the induction and try again.';
    }
    return null;
  };

  const finalizeContractorInductionStatus = async () => {
    const inductedSiteIds = isKioskSiteLocked
      ? getKioskLockedSiteIds()
      : Array.from(new Set([...(contractorInfo.selectedSiteIds || [])]));

    await finalizeSiteInductionForContractor({
      contractorId: contractorInfo.id,
      inductedSiteIds,
      businessUnitIds: contractorInfo.selectedBusinessUnitIds || [],
    });

    setContractorInfo(prev => ({
      ...prev,
      selectedSiteIds: inductedSiteIds,
    }));
  };

  const handleVideoComplete = () => {
    if (!currentInduction.video_url) {
      // No video, go straight to questions or signature
      handleGoToQuestions();
    } else if (hasQuestions) {
      setStep('questions');
    } else {
      setStep('signature');
    }
  };

  const handleGoToQuestions = () => {
    if (hasQuestions) {
      setStep('questions');
    } else {
      setStep('signature');
    }
  };

  const handleQuestionsComplete = () => {
    if (!checkInductionAnswers(currentInduction, answers)) {
      return;
    }

    setStep('signature');
  };

  // ============================================================================
  // RENDER STEPS
  // ============================================================================

  const renderContractorListLoading = (message = 'Loading contractors...') => (
    <View style={{ justifyContent: 'center', alignItems: 'center', paddingVertical: 32 }}>
      <ActivityIndicator size="small" color="#3B82F6" />
      <Text style={{ color: '#9CA3AF', fontSize: 14, marginTop: 8 }}>{message}</Text>
    </View>
  );

  if (loading) {
    return (
      <View style={[styles.container, { justifyContent: 'center', alignItems: 'center' }]}>
        <ActivityIndicator size="large" color="#3B82F6" />
      </View>
    );
  }

  // STEP 1: INFO - First choose existing or new contractor
  if (step === 'info' && isNewContractor === null) {
    return (
      <View style={styles.container}>
        {renderHeader('Contractor Induction', standalone ? onBackToSelection || onCancel : onCancel, standalone ? '←' : '✕')}

        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, justifyContent: 'center' }}>
          <Text style={{ fontSize: 16, fontWeight: '700', color: '#1F2937', marginBottom: 8 }}>
            Which situation applies to you?
          </Text>
          <Text style={{ fontSize: 13, color: '#6B7280', marginBottom: 24, lineHeight: 20 }}>
            Choose the option that best matches you. Picking the wrong one can create a duplicate profile.
          </Text>

          <TouchableOpacity 
            onPress={() => {
              setIsNewContractor(true);
              setCompanySearchText('');
              setShowCompanyDropdown(false);
              setContractorInfo({
                id: '',
                name: '',
                email: '',
                phone: '',
                companyId: '',
                selectedBusinessUnitIds: [],
                selectedSiteIds: [],
                service_ids: [],
              });
              if (onSelectInductionType) {
                onSelectInductionType('new');
              }
            }}
            style={{ backgroundColor: '#E0E7FF', borderRadius: 12, padding: 20, marginBottom: 16, borderLeftWidth: 4, borderLeftColor: '#3B82F6' }}
          >
            <Text style={{ fontSize: 16, fontWeight: '700', color: '#3B82F6', marginBottom: 6, lineHeight: 22 }}>
              I have never been inducted to a site before
            </Text>
            <Text style={{ fontSize: 13, color: '#6B7280', fontWeight: '600' }}>New contractor</Text>
          </TouchableOpacity>

          <TouchableOpacity 
            onPress={() => {
              setIsNewContractor('returning');
              setReturningFilterCompanyId('');
              setReturningFilterBUId('');
              setReturningFilterSiteId('');
              setReturningFilterName('');
              if (onSelectInductionType) {
                onSelectInductionType('returning');
              }
              loadAllContractors();
            }}
            style={{ backgroundColor: '#F0FDF4', borderRadius: 12, padding: 20, borderLeftWidth: 4, borderLeftColor: '#10B981' }}
          >
            <Text style={{ fontSize: 16, fontWeight: '700', color: '#10B981', marginBottom: 6, lineHeight: 22 }}>
              My induction expired and I need to redo it
            </Text>
            <Text style={{ fontSize: 13, color: '#6B7280', fontWeight: '600' }}>Returning contractor</Text>
          </TouchableOpacity>

          <TouchableOpacity 
            onPress={() => {
              if (onSelectInductionType) {
                onSelectInductionType('resume');
              } else {
                handleLoadIncompleteInductions();
              }
            }}
            style={{ backgroundColor: '#FEF3C7', borderRadius: 12, padding: 20, marginTop: 16, borderLeftWidth: 4, borderLeftColor: '#F59E0B' }}
          >
            <Text style={{ fontSize: 16, fontWeight: '700', color: '#D97706', marginBottom: 6, lineHeight: 22 }}>
              I started an induction, but didn't finish it yet
            </Text>
            <Text style={{ fontSize: 13, color: '#6B7280', fontWeight: '600' }}>Resume saved induction</Text>
          </TouchableOpacity>

          <TouchableOpacity 
            onPress={() => {
              setIsNewContractor('add-parts');
              setAddPartsContractorFilterBUId('');
              setAddPartsContractorFilterSiteId('');
              setAddPartsContractorFilterName('');
              setAddPartsFilterBUId('');
              setAddPartsFilterSiteId('');
              setAddPartsFilterName('');
              if (onSelectInductionType) {
                onSelectInductionType('add-parts');
              }
              loadAllContractors();
            }}
            style={{ backgroundColor: '#F3E8FF', borderRadius: 12, padding: 20, marginTop: 16, borderLeftWidth: 4, borderLeftColor: '#A855F7' }}
          >
            <Text style={{ fontSize: 16, fontWeight: '700', color: '#A855F7', marginBottom: 6, lineHeight: 22 }}>
              I have a valid induction, but need to add a site or specific part (e.g. Hot Work)
            </Text>
            <Text style={{ fontSize: 13, color: '#6B7280', fontWeight: '600' }}>Add parts to existing induction</Text>
          </TouchableOpacity>

          {showContractorDropdown && (
            <View style={{ marginTop: 16, backgroundColor: '#F9FAFB', borderRadius: 8 }}>
              <TouchableOpacity 
                onPress={() => setShowContractorDropdown(false)}
                style={{ paddingVertical: 12, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: '#E5E7EB', alignItems: 'center' }}
              >
                <Text style={{ fontSize: 13, color: '#9CA3AF' }}>Close</Text>
              </TouchableOpacity>
              <ScrollView style={{ maxHeight: 300 }}>
                {contractors.map(contractor => (
                  <TouchableOpacity
                    key={contractor.id}
                    onPress={() => handleSelectExistingContractor(contractor.id)}
                    style={{ paddingVertical: 12, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: '#E5E7EB' }}
                  >
                    <Text style={{ fontSize: 14, fontWeight: '500', color: '#1F2937' }}>{contractor.name}</Text>
                    <Text style={{ fontSize: 12, color: '#9CA3AF', marginTop: 2 }}>{contractor.email}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
          )}
        </ScrollView>

        {/* Resume Dialog Moved to Info Screen - See STEP 1 */}
      </View>
    );
  }

  // STEP 0: Choose contractor to resume induction for
  if (step === 'info' && isNewContractor === 'choose-contractor-for-resume') {
    const resumeContractorList = contractors.filter(contractor =>
      matchesContractorFilters(contractor, {
        nameQuery: resumeFilterName,
      })
    );

    return (
      <View style={styles.container}>
        {renderHeader('Select Contractor - Resume', () => {
          setIsNewContractor(null);
          if (onBackToSelection) onBackToSelection();
        })}

        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
          <Text style={{ fontSize: 14, color: '#6B7280', marginBottom: 16 }}>
            Which contractor would you like to resume an induction for?
          </Text>

          <Text style={{ fontSize: 14, fontWeight: '600', color: '#1F2937', marginBottom: 8, marginTop: 8 }}>
            Search by Name
          </Text>
          <TextInput
            style={[styles.input, { marginTop: 0, marginBottom: 12 }]}
            placeholder="Search contractor name or email..."
            value={resumeFilterName}
            onChangeText={setResumeFilterName}
          />

          <Text style={{ fontSize: 14, fontWeight: '600', color: '#1F2937', marginBottom: 8, marginTop: 4 }}>
            Contractors ({resumeContractorList.length})
          </Text>

          <View style={{ backgroundColor: '#F9FAFB', borderRadius: 8, borderWidth: 1, borderColor: '#E5E7EB', maxHeight: 400 }}>
            {resumeContractorsLoading ? (
              renderContractorListLoading()
            ) : resumeContractorList.length === 0 ? (
              <Text style={{ padding: 12, color: '#9CA3AF' }}>No contractors found</Text>
            ) : (
              <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled">
                {resumeContractorList.map(contractor => (
                  <TouchableOpacity
                    key={contractor.id}
                    onPress={() => handleResumeContractorSelected(contractor.id)}
                    style={{ paddingVertical: 12, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: '#E5E7EB', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 14, fontWeight: '500', color: '#1F2937' }}>{contractor.name}</Text>
                      <Text style={{ fontSize: 12, color: '#9CA3AF', marginTop: 2 }}>
                        {getContractorCompanyDisplayName(contractor) || 'Company not listed'}
                      </Text>
                    </View>
                    {contractor.incompleteCount > 0 && (
                      <View style={{ backgroundColor: '#FCD34D', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 12, marginLeft: 8 }}>
                        <Text style={{ fontSize: 11, fontWeight: '600', color: '#78350F' }}>
                          {contractor.incompleteCount} saved
                        </Text>
                      </View>
                    )}
                  </TouchableOpacity>
                ))}
              </ScrollView>
            )}
          </View>
        </ScrollView>
      </View>
    );
  }

  // STEP 0: SELECT CONTRACTOR FOR ADD-PARTS
  if (step === 'info' && isNewContractor === 'add-parts') {
    const addPartsContractorList = contractors.filter(contractor =>
      matchesContractorFilters(contractor, {
        buId: addPartsContractorFilterBUId,
        siteId: addPartsContractorFilterSiteId,
        nameQuery: addPartsContractorFilterName,
      })
    );
    const addPartsSiteOptions = getSitesForBUFilter(addPartsContractorFilterBUId);

    return (
      <View style={styles.container}>
        {renderHeader('Add Parts - Select Contractor', () => {
          setIsNewContractor(null);
        })}

        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
          <Text style={{ fontSize: 14, color: '#6B7280', marginBottom: 16 }}>
            Which contractor needs to add induction sections?
          </Text>

          <Text style={{ fontSize: 14, fontWeight: '600', color: '#1F2937', marginBottom: 8 }}>Filter by Business Unit</Text>
          <TouchableOpacity
            style={{ borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 8, paddingVertical: 12, paddingHorizontal: 12, marginBottom: 4, backgroundColor: addPartsContractorFilterBUId ? '#F3E8FF' : '#F9FAFB' }}
            onPress={() => setShowAddPartsContractorBUDropdown(!showAddPartsContractorBUDropdown)}
          >
            <Text style={{ color: addPartsContractorFilterBUId ? '#A855F7' : '#6B7280', fontSize: 14, fontWeight: '500' }}>
              {addPartsContractorFilterBUId ? businessUnits.find(bu => bu.id === addPartsContractorFilterBUId)?.name || 'Select BU' : 'All Business Units'}
            </Text>
          </TouchableOpacity>
          {showAddPartsContractorBUDropdown && (
            <View style={{ backgroundColor: '#F9FAFB', borderRadius: 8, borderWidth: 1, borderColor: '#E5E7EB', marginBottom: 12, maxHeight: 150 }}>
              <ScrollView>
                <TouchableOpacity onPress={() => { setAddPartsContractorFilterBUId(''); setAddPartsContractorFilterSiteId(''); setShowAddPartsContractorBUDropdown(false); }} style={{ paddingVertical: 10, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: '#E5E7EB' }}>
                  <Text style={{ color: '#1F2937', fontSize: 13 }}>All Business Units</Text>
                </TouchableOpacity>
                {businessUnits.map(bu => (
                  <TouchableOpacity key={bu.id} onPress={() => { setAddPartsContractorFilterBUId(bu.id); setAddPartsContractorFilterSiteId(''); setShowAddPartsContractorBUDropdown(false); }} style={{ paddingVertical: 10, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: '#E5E7EB' }}>
                    <Text style={{ color: '#1F2937', fontSize: 13 }}>{bu.name}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
          )}

          <Text style={{ fontSize: 14, fontWeight: '600', color: '#1F2937', marginBottom: 8, marginTop: 8 }}>Filter by Site</Text>
          <TouchableOpacity
            style={{ borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 8, paddingVertical: 12, paddingHorizontal: 12, marginBottom: 4, backgroundColor: addPartsContractorFilterSiteId ? '#F3E8FF' : '#F9FAFB' }}
            onPress={() => setShowAddPartsContractorSiteDropdown(!showAddPartsContractorSiteDropdown)}
          >
            <Text style={{ color: addPartsContractorFilterSiteId ? '#A855F7' : '#6B7280', fontSize: 14, fontWeight: '500' }}>
              {addPartsContractorFilterSiteId ? allSites.find(site => site.id === addPartsContractorFilterSiteId)?.name || 'Select Site' : 'All Sites'}
            </Text>
          </TouchableOpacity>
          {showAddPartsContractorSiteDropdown && (
            <View style={{ backgroundColor: '#F9FAFB', borderRadius: 8, borderWidth: 1, borderColor: '#E5E7EB', marginBottom: 12, maxHeight: 150 }}>
              <ScrollView>
                <TouchableOpacity onPress={() => { setAddPartsContractorFilterSiteId(''); setShowAddPartsContractorSiteDropdown(false); }} style={{ paddingVertical: 10, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: '#E5E7EB' }}>
                  <Text style={{ color: '#1F2937', fontSize: 13 }}>All Sites</Text>
                </TouchableOpacity>
                {addPartsSiteOptions.map(site => (
                  <TouchableOpacity key={site.id} onPress={() => { setAddPartsContractorFilterSiteId(site.id); setShowAddPartsContractorSiteDropdown(false); }} style={{ paddingVertical: 10, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: '#E5E7EB' }}>
                    <Text style={{ color: '#1F2937', fontSize: 13 }}>{site.name}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
          )}

          <Text style={{ fontSize: 14, fontWeight: '600', color: '#1F2937', marginBottom: 8, marginTop: 8 }}>Search by Name</Text>
          <TextInput
            style={[styles.input, { marginTop: 0, marginBottom: 12 }]}
            placeholder="Search contractor name or email..."
            value={addPartsContractorFilterName}
            onChangeText={setAddPartsContractorFilterName}
          />

          <Text style={{ fontSize: 14, fontWeight: '600', color: '#1F2937', marginBottom: 8, marginTop: 4 }}>
            Contractors ({addPartsContractorList.length})
          </Text>

          <View style={{ backgroundColor: '#F9FAFB', borderRadius: 8, borderWidth: 1, borderColor: '#E5E7EB', maxHeight: 400 }}>
            {contractorsLoading ? (
              renderContractorListLoading()
            ) : addPartsContractorList.length > 0 ? (
              <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled">
                {addPartsContractorList.map(contractor => (
                  <TouchableOpacity
                    key={contractor.id}
                    onPress={() => handleAddPartsContractorSelected(contractor.id)}
                    style={{ paddingVertical: 12, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: '#E5E7EB' }}
                  >
                    <Text style={{ fontSize: 14, fontWeight: '500', color: '#1F2937' }}>{contractor.name}</Text>
                    <Text style={{ fontSize: 12, color: '#9CA3AF', marginTop: 2 }}>
                      {getContractorCompanyDisplayName(contractor) || 'Company not listed'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            ) : (
              <Text style={{ padding: 12, color: '#9CA3AF' }}>No contractors found</Text>
            )}
          </View>
        </ScrollView>
      </View>
    );
  }

  // STEP INFO-ADD-PARTS: SELECT SECTIONS TO ADD
  if (step === 'info-add-parts' && addPartsContractor) {
    const addPartsBUOptions = businessUnits;
    const addPartsSiteOptions = getSitesForBUFilter(addPartsFilterBUId);
    const filteredAllInductions = allInductions.filter(ind =>
      matchesInductionFilters(ind, {
        buId: addPartsFilterBUId,
        siteId: addPartsFilterSiteId,
        nameQuery: addPartsFilterName,
      })
    );
    const incompleteInductions = filteredAllInductions.filter(ind => !completedInductionIds_AddParts.includes(ind.id));
    const completedInductions = filteredAllInductions.filter(ind => completedInductionIds_AddParts.includes(ind.id));
    const selectedCount = Object.values(newInductionsToAdd).filter(v => v).length;

    return (
      <View style={styles.container}>
        {renderHeader(`Add Parts - ${addPartsContractor.name}`, () => {
          setAddPartsContractor(null);
          setIsNewContractor('add-parts');
        })}

        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16 }}>
          {isKioskSiteLocked && compulsoryInductions.length > 0 && (
            <View style={{ backgroundColor: '#FEE2E2', borderLeftWidth: 4, borderLeftColor: '#DC2626', padding: 12, borderRadius: 8, marginBottom: 16 }}>
              <Text style={{ fontSize: 13, fontWeight: '600', color: '#991B1B', marginBottom: 6 }}>
                Still required for {getKioskSiteDisplayName()}
              </Text>
              {compulsoryInductions.map((ind) => (
                <Text key={ind.id} style={{ fontSize: 13, color: '#7F1D1D', marginBottom: 4 }}>
                  • {ind.induction_name}
                </Text>
              ))}
              <TouchableOpacity
                onPress={() => setStep('inductionsList')}
                style={{ marginTop: 8, paddingVertical: 8 }}
              >
                <Text style={{ fontSize: 13, fontWeight: '600', color: '#B91C1C' }}>
                  Complete required inductions for this site first →
                </Text>
              </TouchableOpacity>
            </View>
          )}

          <Text style={{ fontSize: 14, fontWeight: '600', color: '#1F2937', marginBottom: 8 }}>Filter by Business Unit</Text>
          <TouchableOpacity
            style={{ borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 8, paddingVertical: 12, paddingHorizontal: 12, marginBottom: 4, backgroundColor: addPartsFilterBUId ? '#F3E8FF' : '#F9FAFB' }}
            onPress={() => setShowAddPartsBUDropdown(!showAddPartsBUDropdown)}
          >
            <Text style={{ color: addPartsFilterBUId ? '#A855F7' : '#6B7280', fontSize: 14, fontWeight: '500' }}>
              {addPartsFilterBUId ? businessUnits.find(bu => bu.id === addPartsFilterBUId)?.name || 'Select BU' : 'All Business Units'}
            </Text>
          </TouchableOpacity>
          {showAddPartsBUDropdown && (
            <View style={{ backgroundColor: '#F9FAFB', borderRadius: 8, borderWidth: 1, borderColor: '#E5E7EB', marginBottom: 12, maxHeight: 150 }}>
              <ScrollView>
                <TouchableOpacity onPress={() => { setAddPartsFilterBUId(''); setAddPartsFilterSiteId(''); setShowAddPartsBUDropdown(false); }} style={{ paddingVertical: 10, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: '#E5E7EB' }}>
                  <Text style={{ color: '#1F2937', fontSize: 13 }}>All Business Units</Text>
                </TouchableOpacity>
                {addPartsBUOptions.map(bu => (
                  <TouchableOpacity key={bu.id} onPress={() => { setAddPartsFilterBUId(bu.id); setAddPartsFilterSiteId(''); setShowAddPartsBUDropdown(false); }} style={{ paddingVertical: 10, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: '#E5E7EB' }}>
                    <Text style={{ color: '#1F2937', fontSize: 13 }}>{bu.name}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
          )}

          <Text style={{ fontSize: 14, fontWeight: '600', color: '#1F2937', marginBottom: 8, marginTop: 8 }}>Filter by Site</Text>
          <TouchableOpacity
            style={{ borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 8, paddingVertical: 12, paddingHorizontal: 12, marginBottom: 4, backgroundColor: addPartsFilterSiteId ? '#F3E8FF' : '#F9FAFB' }}
            onPress={() => setShowAddPartsSiteDropdown(!showAddPartsSiteDropdown)}
          >
            <Text style={{ color: addPartsFilterSiteId ? '#A855F7' : '#6B7280', fontSize: 14, fontWeight: '500' }}>
              {addPartsFilterSiteId ? allSites.find(site => site.id === addPartsFilterSiteId)?.name || 'Select Site' : 'All Sites'}
            </Text>
          </TouchableOpacity>
          {showAddPartsSiteDropdown && (
            <View style={{ backgroundColor: '#F9FAFB', borderRadius: 8, borderWidth: 1, borderColor: '#E5E7EB', marginBottom: 12, maxHeight: 150 }}>
              <ScrollView>
                <TouchableOpacity onPress={() => { setAddPartsFilterSiteId(''); setShowAddPartsSiteDropdown(false); }} style={{ paddingVertical: 10, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: '#E5E7EB' }}>
                  <Text style={{ color: '#1F2937', fontSize: 13 }}>All Sites</Text>
                </TouchableOpacity>
                {addPartsSiteOptions.map(site => (
                  <TouchableOpacity key={site.id} onPress={() => { setAddPartsFilterSiteId(site.id); setShowAddPartsSiteDropdown(false); }} style={{ paddingVertical: 10, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: '#E5E7EB' }}>
                    <Text style={{ color: '#1F2937', fontSize: 13 }}>{site.name}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
          )}

          <Text style={{ fontSize: 14, fontWeight: '600', color: '#1F2937', marginBottom: 8, marginTop: 8 }}>Search by Name</Text>
          <TextInput
            style={[styles.input, { marginTop: 0, marginBottom: 16 }]}
            placeholder="Search induction name..."
            value={addPartsFilterName}
            onChangeText={setAddPartsFilterName}
          />

          <Text style={{ fontSize: 14, fontWeight: '600', color: '#1F2937', marginBottom: 12 }}>
            Completed Inductions ({completedInductions.length}):
          </Text>
          
          {completedInductions.length > 0 ? (
            <View style={{ backgroundColor: '#F0FDF4', borderRadius: 8, padding: 12, marginBottom: 20 }}>
              {completedInductions.map(ind => {
                const progress = existingInductionProgress.find(p => p.induction_id === ind.id);
                return (
                  <View key={ind.id} style={{ marginBottom: 8, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: '#DCFCE7' }}>
                    <Text style={{ fontSize: 13, fontWeight: '500', color: '#15803D' }}>✓ {ind.induction_name}</Text>
                    {progress?.completed_at && (
                      <Text style={{ fontSize: 11, color: '#6B7280', marginTop: 2 }}>
                        Completed: {new Date(progress.completed_at).toLocaleDateString('en-NZ')}
                      </Text>
                    )}
                  </View>
                );
              })}
            </View>
          ) : null}

          <Text style={{ fontSize: 14, fontWeight: '600', color: '#1F2937', marginBottom: 12 }}>
            Available to Add ({incompleteInductions.length}):
          </Text>

          {incompleteInductions.length > 0 ? (
            <View style={{ backgroundColor: '#F3E8FF', borderRadius: 8, marginBottom: 20 }}>
              {incompleteInductions.map(ind => (
                <TouchableOpacity
                  key={ind.id}
                  onPress={() => {
                    setNewInductionsToAdd(prev => ({
                      ...prev,
                      [ind.id]: !prev[ind.id],
                    }));
                  }}
                  style={{ 
                    paddingVertical: 12, 
                    paddingHorizontal: 12, 
                    borderBottomWidth: 1, 
                    borderBottomColor: '#E9D5FF',
                    flexDirection: 'row',
                    alignItems: 'center',
                    backgroundColor: newInductionsToAdd[ind.id] ? '#F3E8FF' : 'transparent'
                  }}
                >
                  <View style={{ 
                    width: 20, 
                    height: 20, 
                    borderWidth: 2, 
                    borderColor: newInductionsToAdd[ind.id] ? '#A855F7' : '#D8B4FE',
                    borderRadius: 4,
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginRight: 12,
                    backgroundColor: newInductionsToAdd[ind.id] ? '#A855F7' : 'transparent'
                  }}>
                    {newInductionsToAdd[ind.id] && <Text style={{ color: 'white', fontSize: 14, fontWeight: 'bold' }}>✓</Text>}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 13, fontWeight: '500', color: '#1F2937' }}>
                      {ind.induction_name}
                    </Text>
                    {ind.site_id ? (
                      <Text style={{ fontSize: 11, color: '#6B7280', marginTop: 2 }}>
                        Site: {allSites.find((site) => site.id === ind.site_id)?.name || 'Site-specific'}
                      </Text>
                    ) : null}
                  </View>
                </TouchableOpacity>
              ))}
            </View>
          ) : (
            <Text style={{ fontSize: 13, color: '#6B7280', marginBottom: 20 }}>
              All available inductions have been completed.
            </Text>
          )}

          {selectedCount > 0 && (
            <TouchableOpacity
              onPress={() => {
                // Load the selected inductions into the queue
                const selectedIds = Object.keys(newInductionsToAdd).filter(id => newInductionsToAdd[id]);
                const inductionsToAdd = allInductions.filter(ind => selectedIds.includes(ind.id));
                const siteIdsFromSelection = [
                  ...new Set(inductionsToAdd.map((ind) => ind.site_id).filter(Boolean)),
                ];
                const mergedSiteIds = Array.from(
                  new Set([
                    ...(addPartsContractor.site_ids || []),
                    ...siteIdsFromSelection,
                    ...(isKioskSiteLocked ? getKioskLockedSiteIds() : []),
                  ]),
                );

                // Set contractor info for add-parts flow
                setContractorInfo({
                  id: addPartsContractor.id,
                  name: addPartsContractor.name,
                  email: addPartsContractor.email,
                  phone: addPartsContractor.phone || '',
                  companyId: addPartsContractor.company_id,
                  selectedBusinessUnitIds: kioskBusinessUnitId
                    ? Array.from(new Set([...(addPartsContractor.business_unit_ids || []), kioskBusinessUnitId]))
                    : (addPartsContractor.business_unit_ids || []),
                  selectedSiteIds: mergedSiteIds.length > 0 ? mergedSiteIds : getKioskLockedSiteIds(),
                  service_ids: addPartsContractor.service_ids || [],
                });
                setSelectedContractorId(addPartsContractor.id);
                setLoadSavedAnswersOnOpen(false);
                setIsNewContractor('add-parts');

                const compulsoryToAdd = inductionsToAdd.filter((ind) => ind.is_compulsory);
                const optionalToAdd = inductionsToAdd.filter((ind) => !ind.is_compulsory);
                setCompulsoryInductions(compulsoryToAdd);
                setOptionalInductions(optionalToAdd);
                setSelectedOptionalIds(optionalToAdd.map((ind) => ind.id));
                setInductionQueue(inductionsToAdd);
                setStep('inductionsList');
              }}
              style={{ backgroundColor: '#A855F7', paddingVertical: 14, paddingHorizontal: 16, borderRadius: 8, alignItems: 'center', marginTop: 12 }}
            >
              <Text style={{ fontSize: 14, fontWeight: '600', color: 'white' }}>
                Add {selectedCount} Section{selectedCount > 1 ? 's' : ''} to Induction
              </Text>
            </TouchableOpacity>
          )}
        </ScrollView>
      </View>
    );
  }

  // STEP 0: Choose incomplete induction to resume — handled via choose-contractor-for-resume flow

  // RETURNING CONTRACTOR FILTER SCREEN - Select contractor to redo induction
  if (step === 'info' && isNewContractor === 'returning') {
    const returningSiteOptions = getSitesForBUFilter(returningFilterBUId);
    const filteredList = contractors.filter(contractor =>
      matchesContractorFilters(contractor, {
        buId: returningFilterBUId,
        companyId: returningFilterCompanyId,
        siteId: returningFilterSiteId,
        nameQuery: returningFilterName,
      })
    );

    return (
      <View style={styles.container}>
        {renderHeader('Select Contractor - Redo', () => {
          setIsNewContractor(null);
          if (onBackToSelection) onBackToSelection();
        })}

        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
          {/* Business Unit Filter */}
          <Text style={{ fontSize: 14, fontWeight: '600', color: '#1F2937', marginBottom: 8 }}>
            Filter by Business Unit
          </Text>
          <TouchableOpacity
            style={{
              borderWidth: 1,
              borderColor: '#E5E7EB',
              borderRadius: 8,
              paddingVertical: 12,
              paddingHorizontal: 12,
              marginBottom: 4,
              backgroundColor: returningFilterBUId ? '#E0E7FF' : '#F9FAFB',
            }}
            onPress={() => setShowReturningBUDropdown(!showReturningBUDropdown)}
          >
            <Text style={{ color: returningFilterBUId ? '#3B82F6' : '#6B7280', fontSize: 14, fontWeight: '500' }}>
              {returningFilterBUId 
                ? businessUnits.find(bu => bu.id === returningFilterBUId)?.name || 'Select BU'
                : 'All Business Units'}
            </Text>
          </TouchableOpacity>

          {showReturningBUDropdown && (
            <View style={{ backgroundColor: '#F9FAFB', borderRadius: 8, borderWidth: 1, borderColor: '#E5E7EB', marginBottom: 12, maxHeight: 150 }}>
              <ScrollView>
                <TouchableOpacity
                  onPress={() => {
                    setReturningFilterBUId('');
                    setReturningFilterSiteId('');
                    setShowReturningBUDropdown(false);
                  }}
                  style={{ paddingVertical: 10, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: '#E5E7EB' }}
                >
                  <Text style={{ color: '#1F2937', fontSize: 13 }}>All Business Units</Text>
                </TouchableOpacity>
                {businessUnits.map(bu => (
                  <TouchableOpacity
                    key={bu.id}
                    onPress={() => {
                      setReturningFilterBUId(bu.id);
                      setReturningFilterSiteId('');
                      setShowReturningBUDropdown(false);
                    }}
                    style={{ paddingVertical: 10, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: '#E5E7EB' }}
                  >
                    <Text style={{ color: '#1F2937', fontSize: 13 }}>{bu.name}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
          )}

          {/* Site Filter */}
          <Text style={{ fontSize: 14, fontWeight: '600', color: '#1F2937', marginBottom: 8, marginTop: 8 }}>
            Filter by Site
          </Text>
          <TouchableOpacity
            style={{
              borderWidth: 1,
              borderColor: '#E5E7EB',
              borderRadius: 8,
              paddingVertical: 12,
              paddingHorizontal: 12,
              marginBottom: 4,
              backgroundColor: returningFilterSiteId ? '#E0E7FF' : '#F9FAFB',
            }}
            onPress={() => setShowReturningSiteDropdown(!showReturningSiteDropdown)}
          >
            <Text style={{ color: returningFilterSiteId ? '#3B82F6' : '#6B7280', fontSize: 14, fontWeight: '500' }}>
              {returningFilterSiteId
                ? allSites.find(site => site.id === returningFilterSiteId)?.name || 'Select Site'
                : 'All Sites'}
            </Text>
          </TouchableOpacity>

          {showReturningSiteDropdown && (
            <View style={{ backgroundColor: '#F9FAFB', borderRadius: 8, borderWidth: 1, borderColor: '#E5E7EB', marginBottom: 12, maxHeight: 150 }}>
              <ScrollView>
                <TouchableOpacity
                  onPress={() => {
                    setReturningFilterSiteId('');
                    setShowReturningSiteDropdown(false);
                  }}
                  style={{ paddingVertical: 10, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: '#E5E7EB' }}
                >
                  <Text style={{ color: '#1F2937', fontSize: 13 }}>All Sites</Text>
                </TouchableOpacity>
                {returningSiteOptions.map(site => (
                  <TouchableOpacity
                    key={site.id}
                    onPress={() => {
                      setReturningFilterSiteId(site.id);
                      setShowReturningSiteDropdown(false);
                    }}
                    style={{ paddingVertical: 10, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: '#E5E7EB' }}
                  >
                    <Text style={{ color: '#1F2937', fontSize: 13 }}>{site.name}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
          )}

          {/* Company Filter */}
          <Text style={{ fontSize: 14, fontWeight: '600', color: '#1F2937', marginBottom: 8, marginTop: 8 }}>
            Filter by Company
          </Text>
          <TouchableOpacity
            style={{
              borderWidth: 1,
              borderColor: '#E5E7EB',
              borderRadius: 8,
              paddingVertical: 12,
              paddingHorizontal: 12,
              marginBottom: 4,
              backgroundColor: returningFilterCompanyId ? '#E0E7FF' : '#F9FAFB',
            }}
            onPress={() => setShowReturningCompanyDropdown(!showReturningCompanyDropdown)}
          >
            <Text style={{ color: returningFilterCompanyId ? '#3B82F6' : '#6B7280', fontSize: 14, fontWeight: '500' }}>
              {returningFilterCompanyId 
                ? companies.find(c => c.id === returningFilterCompanyId)?.name || 'Select Company'
                : 'All Companies'}
            </Text>
          </TouchableOpacity>

          {showReturningCompanyDropdown && (
            <View style={{ backgroundColor: '#F9FAFB', borderRadius: 8, borderWidth: 1, borderColor: '#E5E7EB', marginBottom: 12, maxHeight: 150 }}>
              <ScrollView>
                <TouchableOpacity
                  onPress={() => {
                    setReturningFilterCompanyId('');
                    setShowReturningCompanyDropdown(false);
                  }}
                  style={{ paddingVertical: 10, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: '#E5E7EB' }}
                >
                  <Text style={{ color: '#1F2937', fontSize: 13 }}>All Companies</Text>
                </TouchableOpacity>
                {companies.map(company => (
                  <TouchableOpacity
                    key={company.id}
                    onPress={() => {
                      setReturningFilterCompanyId(company.id);
                      setShowReturningCompanyDropdown(false);
                    }}
                    style={{ paddingVertical: 10, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: '#E5E7EB' }}
                  >
                    <Text style={{ color: '#1F2937', fontSize: 13 }}>{company.name}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
          )}

          <Text style={{ fontSize: 14, fontWeight: '600', color: '#1F2937', marginBottom: 8, marginTop: 8 }}>
            Search by Name
          </Text>
          <TextInput
            style={[styles.input, { marginTop: 0, marginBottom: 12 }]}
            placeholder="Search contractor name or email..."
            value={returningFilterName}
            onChangeText={setReturningFilterName}
          />

          {/* Contractors List */}
          <Text style={{ fontSize: 14, fontWeight: '600', color: '#1F2937', marginBottom: 8, marginTop: 4 }}>
            Contractors ({filteredList.length})
          </Text>

          <View style={{ backgroundColor: '#F9FAFB', borderRadius: 8, borderWidth: 1, borderColor: '#E5E7EB', maxHeight: 400 }}>
            {contractorsLoading ? (
              renderContractorListLoading()
            ) : filteredList.length === 0 ? (
              <View style={{ justifyContent: 'center', alignItems: 'center', paddingVertical: 32 }}>
                <Text style={{ color: '#9CA3AF', fontSize: 14 }}>No contractors found</Text>
              </View>
            ) : (
              <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled">
                {filteredList.map(contractor => (
                  <TouchableOpacity
                    key={contractor.id}
                    onPress={() => handleSelectExistingContractor(contractor.id)}
                    style={{ paddingVertical: 12, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: '#E5E7EB' }}
                  >
                    <Text style={{ fontSize: 14, fontWeight: '500', color: '#1F2937' }}>{contractor.name}</Text>
                    <Text style={{ fontSize: 12, color: '#9CA3AF', marginTop: 2 }}>
                      {getContractorCompanyDisplayName(contractor) || 'Company not listed'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            )}
          </View>
        </ScrollView>
      </View>
    );
  }

  // STEP 1: INFO - Fill in contractor details
  if (step === 'info' && isNewContractor !== null && isNewContractor !== 'choose-contractor-for-resume' && isNewContractor !== 'resume' && isNewContractor !== 'returning') {
    return (
      <View style={styles.container}>
        {renderHeader(isNewContractor ? 'Your Information' : 'Review Information', () => { 
          setIsNewContractor(null); 
          setShowContractorDropdown(false);
          if (onBackToSelection) onBackToSelection();
        })}

        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ padding: 16 }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          {isNewContractor && (
            <Text style={{ fontSize: 13, color: '#6B7280', marginBottom: 16, fontStyle: 'italic' }}>
              Please fill in your details to get started
            </Text>
          )}
          {!isNewContractor && (
            <Text style={{ fontSize: 13, color: '#6B7280', marginBottom: 16, fontStyle: 'italic' }}>
              Review and update your information if needed, then select inductions to redo
            </Text>
          )}

          <Text style={styles.label}>Full Name *</Text>
          <TextInput
            style={[styles.input, validationErrors.name ? { borderColor: '#DC2626', borderWidth: 2 } : {}]}
            placeholder="John Smith"
            value={contractorInfo.name}
            onChangeText={(text) => {
              setContractorInfo({ ...contractorInfo, name: text });
              if (!validateContractorFullName(text)) {
                setValidationErrors(prev => ({ ...prev, name: undefined }));
              }
            }}
          />
          {validationErrors.name && <Text style={{ fontSize: 12, color: '#DC2626', marginTop: 4, marginBottom: 12 }}>{validationErrors.name}</Text>}

          <Text style={[styles.label, { marginTop: 16 }]}>Email *</Text>
          <TextInput
            style={[styles.input, validationErrors.email ? { borderColor: '#DC2626', borderWidth: 2 } : {}]}
            placeholder="john@example.com"
            keyboardType="email-address"
            value={contractorInfo.email}
            onChangeText={(text) => {
              setContractorInfo({ ...contractorInfo, email: text });
              if (text.includes('@')) {
                setValidationErrors(prev => ({ ...prev, email: undefined }));
              }
            }}
          />
          {validationErrors.email && <Text style={{ fontSize: 12, color: '#DC2626', marginTop: 4, marginBottom: 12 }}>{validationErrors.email}</Text>}

          <Text style={[styles.label, { marginTop: 16 }]}>Phone Number *</Text>
          <TextInput
            style={[styles.input, validationErrors.phone ? { borderColor: '#DC2626', borderWidth: 2 } : {}]}
            placeholder="0211234567"
            keyboardType="phone-pad"
            value={contractorInfo.phone}
            onChangeText={(text) => {
              const phone = sanitizePhoneInput(text);
              setContractorInfo({ ...contractorInfo, phone });
              if (!validateContractorPhone(phone)) {
                setValidationErrors(prev => ({ ...prev, phone: undefined }));
              }
            }}
          />
          {validationErrors.phone && <Text style={{ fontSize: 12, color: '#DC2626', marginTop: 4, marginBottom: 12 }}>{validationErrors.phone}</Text>}

          <Text style={[styles.label, { marginTop: 16 }]}>Company *</Text>
          <View style={{ zIndex: 20, position: 'relative' }}>
          <TextInput
            style={[styles.input, { marginBottom: 0 }, validationErrors.company ? { borderColor: '#DC2626', borderWidth: 2 } : {}]}
            placeholder="Search or type company name..."
            value={getCompanyFieldDisplayValue()}
            onChangeText={(text) => {
              setCompanySearchText(text);
              setContractorInfo((prev) => ({ ...prev, companyId: '' }));
              setShowCompanyDropdown(true);
            }}
            onFocus={() => setShowCompanyDropdown(true)}
          />
          {showCompanyDropdown && (
            <View
              style={{
                backgroundColor: '#F9FAFB',
                borderRadius: 0,
                borderBottomLeftRadius: 8,
                borderBottomRightRadius: 8,
                marginBottom: 0,
                marginTop: 0,
                borderWidth: 1,
                borderColor: '#E5E7EB',
                zIndex: 30,
                elevation: 8,
                ...(Platform.OS === 'web' ? { position: 'relative' } : {}),
              }}
            >
              {companySearchResults.map(company => (
                  <TouchableOpacity
                    key={company.id}
                    onPress={() => handleSelectSearchCompany(company)}
                    onMouseDown={handleCompanyResultPointerDown}
                    style={{ paddingVertical: 12, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: '#E5E7EB' }}
                  >
                    <Text style={{ fontSize: 14, color: '#1F2937', fontWeight: '500' }}>{company.name}</Text>
                  </TouchableOpacity>
                ))}
              {companySearchResults.length === 0 && companySearchText.trim() && (
                <TouchableOpacity
                  onPress={() => {
                    setNewCompanyName(companySearchText);
                    setShowCompanyDropdown(false);
                    setShowAddCompanyModal(true);
                  }}
                  onMouseDown={handleCompanyResultPointerDown}
                  style={{ paddingVertical: 12, paddingHorizontal: 12, backgroundColor: '#E0E7FF' }}
                >
                  <Text style={{ fontSize: 14, color: '#3B82F6', fontWeight: '600' }}>+ Add "{companySearchText}"</Text>
                </TouchableOpacity>
              )}
            </View>
          )}
          </View>
          {validationErrors.company && <Text style={{ fontSize: 12, color: '#DC2626', marginTop: 4, marginBottom: 12 }}>{validationErrors.company}</Text>}

          <Text style={[styles.label, { marginTop: 16 }]}>Business Units (select one or more) *</Text>
          <View style={{ gap: 8, paddingBottom: validationErrors.businessUnits ? 4 : 0 }}>
            {businessUnits.map(bu => {
              const isSelected = (contractorInfo.selectedBusinessUnitIds || []).includes(bu.id);
              return (
                <TouchableOpacity
                  key={bu.id}
                  onPress={() => {
                    handleBusinessUnitChange(bu.id);
                    setValidationErrors(prev => ({ ...prev, businessUnits: undefined }));
                  }}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    paddingVertical: 12,
                    paddingHorizontal: 12,
                    borderRadius: 8,
                    backgroundColor: isSelected ? '#E0E7FF' : '#F3F4F6',
                  }}
                >
                  <View style={{ width: 18, height: 18, borderRadius: 3, borderWidth: 2, borderColor: '#3B82F6', alignItems: 'center', justifyContent: 'center', backgroundColor: isSelected ? '#3B82F6' : 'white', marginRight: 10 }}>
                    {isSelected && <Text style={{ color: 'white', fontWeight: '700', fontSize: 12 }}>✓</Text>}
                  </View>
                  <Text style={{ fontSize: 14, fontWeight: isSelected ? '600' : '400' }}>{bu.name}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          {validationErrors.businessUnits && <Text style={{ fontSize: 12, color: '#DC2626', marginTop: 4, marginBottom: 12 }}>{validationErrors.businessUnits}</Text>}

          {sites.length > 0 && (
            <>
              <Text style={[styles.label, { marginTop: 16 }]}>
                {isKioskSiteLocked ? 'Site' : 'Sites (select one or more)'}
              </Text>
              {isKioskSiteLocked && (
                <Text style={{ fontSize: 12, color: '#4B5563', marginBottom: 8, lineHeight: 18 }}>
                  This step adds induction modules for the current kiosk site only.
                </Text>
              )}
              <View style={{ gap: 8, paddingBottom: validationErrors.sites ? 4 : 0 }}>
                {(isKioskSiteLocked
                  ? sites.filter((site) => site.id === kioskSiteId)
                  : sites
                ).map(site => {
                  const isSelected = getEffectiveSelectedSiteIds(contractorInfo.selectedSiteIds).includes(site.id);
                  return (
                    <TouchableOpacity
                      key={site.id}
                      disabled={isKioskSiteLocked}
                      onPress={() => {
                        toggleSiteSelection(site.id);
                        setValidationErrors(prev => ({ ...prev, sites: undefined }));
                      }}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        paddingVertical: 12,
                        paddingHorizontal: 12,
                        borderRadius: 8,
                        backgroundColor: isSelected ? '#E0E7FF' : '#F3F4F6',
                        borderWidth: validationErrors.sites ? 1 : 0,
                        borderColor: validationErrors.sites ? '#DC2626' : 'transparent',
                      }}
                    >
                      <View style={{ width: 18, height: 18, borderRadius: 3, borderWidth: 2, borderColor: '#3B82F6', alignItems: 'center', justifyContent: 'center', backgroundColor: isSelected ? '#3B82F6' : 'white', marginRight: 10 }}>
                        {isSelected && <Text style={{ color: 'white', fontWeight: '700', fontSize: 12 }}>✓</Text>}
                      </View>
                      <Text style={{ fontSize: 14, fontWeight: isSelected ? '600' : '400' }}>{site.name}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              {validationErrors.sites && <Text style={{ fontSize: 12, color: '#DC2626', marginTop: 4, marginBottom: 12 }}>{validationErrors.sites}</Text>}
            </>
          )}

          {error && <Text style={{ color: '#DC2626', marginTop: 16 }}>{error}</Text>}

          <View style={{ marginTop: 24, backgroundColor: '#3B82F6', paddingVertical: 12, paddingHorizontal: 16, borderRadius: 8, alignItems: 'center' }}>
            <TouchableOpacity
              onPress={handleInfoContinue}
              style={{ width: '100%', alignItems: 'center' }}
            >
              <Text style={{ color: 'white', fontSize: 16, fontWeight: '600' }}>Continue</Text>
            </TouchableOpacity>
          </View>

          <View style={{ height: 40 }} />
        </ScrollView>

        {/* Add Company Modal */}
        <Modal visible={showAddCompanyModal} animationType="slide" transparent>
          <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center', padding: 16 }}>
            <View style={{ backgroundColor: 'white', borderRadius: 12, padding: 20, width: '100%', maxWidth: 400 }}>
              <Text style={{ fontSize: 18, fontWeight: '700', marginBottom: 8, color: '#1F2937' }}>Add New Company</Text>
              <Text style={{ fontSize: 13, color: '#6B7280', marginBottom: 16 }}>This will be marked as manually created</Text>
              <TextInput
                style={[styles.input, { marginBottom: 16 }]}
                placeholder="Company Name"
                value={newCompanyName}
                onChangeText={setNewCompanyName}
              />
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 20 }}>
                <TouchableOpacity
                  onPress={() => {
                    setShowAddCompanyModal(false);
                    setNewCompanyName('');
                    setCompanySearchText('');
                  }}
                  style={{ flex: 1, backgroundColor: '#E5E7EB', paddingVertical: 12, paddingHorizontal: 16, borderRadius: 8, alignItems: 'center' }}
                >
                  <Text style={{ color: '#374151', fontSize: 14, fontWeight: '600' }}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={handleAddCompany}
                  disabled={loading}
                  style={{ flex: 1, backgroundColor: loading ? '#9CA3AF' : '#3B82F6', paddingVertical: 12, paddingHorizontal: 16, borderRadius: 8, alignItems: 'center' }}
                >
                  <Text style={{ color: 'white', fontSize: 14, fontWeight: '600' }}>{loading ? 'Adding...' : 'Create'}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>

        {renderResumeDialog()}
      </View>
    );
  }

  // STEP 1b: SELECT SERVICES
  if (step === 'selectServices') {
    return (
      <View style={styles.container}>
        {renderHeader('Your Services', () => setStep('info'))}

        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16 }}>
          <View style={{ backgroundColor: '#EFF6FF', borderLeftWidth: 4, borderLeftColor: '#3B82F6', padding: 12, borderRadius: 8, marginBottom: 16 }}>
            <Text style={{ fontSize: 13, color: '#1E40AF', lineHeight: 18 }}>
              Select the service or services you will provide on site. This determines which inductions you need to complete.
            </Text>
          </View>

          <Text style={[styles.label, { marginTop: 0 }]}>Services (select one or more) *</Text>

          {servicesLoading ? (
            renderContractorListLoading('Loading services...')
          ) : availableServices.length === 0 ? (
            <Text style={{ fontSize: 13, color: '#9CA3AF', fontStyle: 'italic', marginBottom: 12 }}>
              No services found for the selected business units.
            </Text>
          ) : (
            <View style={{ gap: 8, paddingBottom: validationErrors.services ? 4 : 0 }}>
              {availableServices.map(service => {
                const isSelected = (contractorInfo.service_ids || []).includes(service.id);
                return (
                  <TouchableOpacity
                    key={service.id}
                    onPress={() => toggleServiceSelection(service.id)}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      paddingVertical: 12,
                      paddingHorizontal: 12,
                      borderRadius: 8,
                      backgroundColor: isSelected ? '#E0E7FF' : '#F3F4F6',
                      borderWidth: validationErrors.services ? 1 : 0,
                      borderColor: validationErrors.services ? '#DC2626' : 'transparent',
                    }}
                  >
                    <View style={{ width: 18, height: 18, borderRadius: 3, borderWidth: 2, borderColor: '#3B82F6', alignItems: 'center', justifyContent: 'center', backgroundColor: isSelected ? '#3B82F6' : 'white', marginRight: 10 }}>
                      {isSelected && <Text style={{ color: 'white', fontWeight: '700', fontSize: 12 }}>✓</Text>}
                    </View>
                    <Text style={{ fontSize: 14, fontWeight: isSelected ? '600' : '400', flex: 1 }}>
                      {service.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
          {validationErrors.services && (
            <Text style={{ fontSize: 12, color: '#DC2626', marginTop: 4, marginBottom: 12 }}>
              {validationErrors.services}
            </Text>
          )}

          <View style={{ marginTop: 24, backgroundColor: loading ? '#9CA3AF' : '#3B82F6', paddingVertical: 12, paddingHorizontal: 16, borderRadius: 8, alignItems: 'center' }}>
            <TouchableOpacity
              onPress={handleServicesContinue}
              disabled={loading}
              style={{ width: '100%', alignItems: 'center' }}
            >
              {loading ? (
                <ActivityIndicator color="white" />
              ) : (
                <Text style={{ color: 'white', fontSize: 16, fontWeight: '600' }}>Continue</Text>
              )}
            </TouchableOpacity>
          </View>

          <View style={{ height: 40 }} />
        </ScrollView>
        {renderResumeDialog()}
      </View>
    );
  }

  // STEP 2: INDUCTIONS LIST
  if (step === 'inductionsList') {
    const inductionCount = selectedOptionalIds.length + compulsoryInductions.length;
    const hasAvailableInductions = compulsoryInductions.length > 0 || optionalInductions.length > 0;
    const canSkipOptionalForAddParts = isNewContractor === 'add-parts'
      && compulsoryInductions.length === 0
      && optionalInductions.length > 0;
    const canStartInductions = inductionCount > 0 || canSkipOptionalForAddParts;

    return (
      <View style={styles.container}>
        {renderHeader('Select Inductions', () => {
          if (isNewContractor === 'add-parts') {
            if (onCancel) {
              onCancel();
            } else {
              setStep('info');
            }
          } else {
            setStep('selectServices');
          }
        })}

        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16 }}>
          {isNewContractor === 'add-parts' && isKioskSiteLocked ? (
            <View style={{ backgroundColor: '#EFF6FF', borderLeftWidth: 4, borderLeftColor: '#3B82F6', padding: 12, borderRadius: 8, marginBottom: 12 }}>
              <Text style={{ fontSize: 13, color: '#1E40AF', lineHeight: 18, fontWeight: '600' }}>
                Required for {getKioskSiteDisplayName()}
              </Text>
              <Text style={{ fontSize: 13, color: '#1E40AF', lineHeight: 18, marginTop: 4 }}>
                Complete the required inductions below for this site. You can add optional sections here, or browse other sites afterward.
              </Text>
            </View>
          ) : (
            <View style={{ backgroundColor: '#EFF6FF', borderLeftWidth: 4, borderLeftColor: '#3B82F6', padding: 12, borderRadius: 8, marginBottom: 16 }}>
              <Text style={{ fontSize: 13, color: '#1E40AF', lineHeight: 18 }}>
                Required inductions are selected automatically. Select any optional inductions that match the work you will do on site.
              </Text>
            </View>
          )}

          {isNewContractor === 'add-parts' && isKioskSiteLocked && addPartsContractor && (
            <TouchableOpacity
              onPress={openAddPartsCatalogFromKiosk}
              style={{
                borderWidth: 1,
                borderColor: '#A855F7',
                borderRadius: 8,
                paddingVertical: 12,
                paddingHorizontal: 12,
                marginBottom: 16,
                backgroundColor: '#FAF5FF',
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: '600', color: '#7E22CE', textAlign: 'center' }}>
                Browse or add inductions for other sites
              </Text>
            </TouchableOpacity>
          )}

          {isNewContractor === 'add-parts' && completedInductionIds_AddParts.length > 0 && (
            <>
              <Text style={{ fontSize: 14, fontWeight: '700', color: '#15803D', marginBottom: 12 }}>
                ALREADY COMPLETED
              </Text>
              {allInductions
                .filter((ind) => completedInductionIds_AddParts.includes(ind.id))
                .map((ind) => (
                  <View
                    key={ind.id}
                    style={{
                      paddingVertical: 12,
                      paddingHorizontal: 12,
                      borderRadius: 8,
                      backgroundColor: '#F0FDF4',
                      marginBottom: 8,
                      borderLeftWidth: 3,
                      borderLeftColor: '#10B981',
                    }}
                  >
                    <Text style={{ fontWeight: '600', color: '#15803D', fontSize: 14 }}>
                      ✓ {ind.induction_name}
                    </Text>
                  </View>
                ))}
            </>
          )}

          {!isNewContractor && selectedOptionalIds.length > 0 && (
            <View style={{ backgroundColor: '#F0FDF4', borderLeftWidth: 4, borderLeftColor: '#10B981', padding: 12, borderRadius: 8, marginBottom: 16 }}>
              <Text style={{ fontSize: 13, color: '#166534', fontWeight: '600' }}>
                ↩️ Previously Selected
              </Text>
              <Text style={{ fontSize: 12, color: '#15803d', marginTop: 4 }}>
                {selectedOptionalIds.length} optional induction(s) from your last visit are pre-selected. You can add more or remove any.
              </Text>
            </View>
          )}

          {compulsoryInductions.length > 0 && (
            <>
              <Text style={{ fontSize: 14, fontWeight: '700', color: '#DC2626', marginBottom: 12 }}>
                REQUIRED INDUCTIONS
              </Text>
              {compulsoryInductions.map(ind => (
                <TouchableOpacity
                  key={ind.id}
                  style={{
                    paddingVertical: 12,
                    paddingHorizontal: 12,
                    borderRadius: 8,
                    backgroundColor: '#FEE2E2',
                    marginBottom: 8,
                    borderLeftWidth: 3,
                    borderLeftColor: '#DC2626',
                  }}
                >
                  <Text style={{ fontWeight: '600', color: '#1F2937', fontSize: 14 }}>
                    {ind.induction_name}
                  </Text>
                  {ind.video_url && <Text style={{ fontSize: 12, color: '#DC2626', marginTop: 4 }}>📹 Video included</Text>}
                </TouchableOpacity>
              ))}
            </>
          )}

          {optionalInductions.length > 0 && (
            <>
              <Text style={{ fontSize: 14, fontWeight: '700', color: '#3B82F6', marginTop: compulsoryInductions.length ? 24 : 0, marginBottom: 12 }}>
                OPTIONAL INDUCTIONS
              </Text>
              {optionalInductions.map(ind => (
                <TouchableOpacity
                  key={ind.id}
                  onPress={() => toggleInductionSelection(ind.id)}
                  style={{
                    paddingVertical: 12,
                    paddingHorizontal: 12,
                    borderRadius: 8,
                    backgroundColor: selectedOptionalIds.includes(ind.id) ? '#E0E7FF' : '#F9FAFB',
                    marginBottom: 8,
                    borderLeftWidth: 3,
                    borderLeftColor: selectedOptionalIds.includes(ind.id) ? '#3B82F6' : '#E5E7EB',
                    flexDirection: 'row',
                    alignItems: 'center',
                  }}
                >
                  <View
                    style={{
                      width: 20,
                      height: 20,
                      borderRadius: 4,
                      borderWidth: 2,
                      borderColor: '#3B82F6',
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: selectedOptionalIds.includes(ind.id) ? '#3B82F6' : 'white',
                      marginRight: 12,
                    }}
                  >
                    {selectedOptionalIds.includes(ind.id) && (
                      <Text style={{ color: 'white', fontWeight: '700' }}>✓</Text>
                    )}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontWeight: '600', color: '#1F2937', fontSize: 14 }}>
                      {ind.induction_name}
                    </Text>
                  </View>
                </TouchableOpacity>
              ))}
            </>
          )}

          {!hasAvailableInductions && (
            <View style={{ backgroundColor: '#FEF3C7', borderLeftWidth: 4, borderLeftColor: '#F59E0B', padding: 14, borderRadius: 8, marginBottom: 16 }}>
              <Text style={{ fontSize: 14, fontWeight: '700', color: '#92400E', marginBottom: 4 }}>
                No inductions found
              </Text>
              <Text style={{ fontSize: 13, color: '#92400E', lineHeight: 18 }}>
                No contractor inductions are assigned to the selected business unit and site. Please ask the site team to confirm your details.
              </Text>
            </View>
          )}

          <View style={{ marginTop: 24, marginBottom: 40 }}>
            <TouchableOpacity 
              style={{ backgroundColor: canStartInductions ? '#3B82F6' : '#9CA3AF', paddingVertical: 14, paddingHorizontal: 16, borderRadius: 8, alignItems: 'center' }}
              onPress={handleStartInductions}
              disabled={!canStartInductions}
            >
              <Text style={{ color: 'white', fontSize: 16, fontWeight: '600' }}>
                {canSkipOptionalForAddParts && inductionCount === 0
                  ? 'Continue Without Optional Inductions'
                  : `Start Inductions (${inductionCount})`}
              </Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </View>
    );
  }

  // STEP 3: INDUCTION BOARD - Dashboard view of all inductions
  if (step === 'inductionBoard') {
    const isAllCompulsoryDone = compulsoryInductions.every(ind => completedInductionIds.includes(ind.id));
    
    const handleOpenInduction = async (induction) => {
      try {
        setLoading(true);
        
        // Only load saved answers when explicitly resuming
        let savedAnswers = {};
        if (loadSavedAnswersOnOpen) {
          const progressRecord = await getInductionProgress(contractorInfo.id, induction.id);
          savedAnswers = progressRecord?.answers || {};
        }
        
        // Normalize the induction data to ensure correct answers match question type
        const normalizedInduction = { ...induction };
        for (let i = 1; i <= 3; i++) {
          const qType = `question_${i}_type`;
          const qCorrect = `question_${i}_correct_answer`;
          
          // For single-select, ensure it's a number
          if ((normalizedInduction[qType] || 'single-select') === 'single-select') {
            if (Array.isArray(normalizedInduction[qCorrect])) {
              normalizedInduction[qCorrect] = normalizedInduction[qCorrect][0] ?? 0;
            } else if (typeof normalizedInduction[qCorrect] !== 'number') {
              normalizedInduction[qCorrect] = 0;
            }
          } else {
            // For multi-select, ensure it's an array
            if (typeof normalizedInduction[qCorrect] === 'number') {
              normalizedInduction[qCorrect] = [normalizedInduction[qCorrect]];
            } else if (!Array.isArray(normalizedInduction[qCorrect])) {
              normalizedInduction[qCorrect] = [];
            }
          }
        }
        
        // Start the induction in the database if not already started
        await startInduction(contractorInfo.id, induction.id, { redo: isNewContractor === false });
        
        setCurrentModalInduction(normalizedInduction);
        setSelectedInductionId(induction.id);
        setModalStep('video');
        setModalAnswers(savedAnswers);
        setModalAnswerValidation({ missing: [], incorrect: [] });
        setShowModalAnswerFeedback(false);
        setRevealedQuestionNums([]);
        setModalVisible(true);
      } catch (error) {
        Alert.alert('Error', 'Failed to start induction: ' + error.message);
      } finally {
        setLoading(false);
      }
    };

    const handleCompleteInduction = async () => {
      if (!currentModalInduction || !contractorInfo.id) return;

      if (!checkInductionAnswers(currentModalInduction, modalAnswers, { showInlineErrors: true })) {
        setModalStep('questions');
        return;
      }
      
      try {
        setLoading(true);
        console.log('🏁 Completing induction:', currentModalInduction.id);
        
        // Save answers if there are any
        if (Object.keys(modalAnswers).length > 0) {
          console.log('💾 Saving answers before completion...', modalAnswers);
          try {
            await saveInductionAnswers(contractorInfo.id, currentModalInduction.id, modalAnswers);
          } catch (savErr) {
            // Log but don't block completion - answers might already be saved
            console.warn('⚠️ Could not save answers, continuing with completion:', savErr.message);
          }
        }
        
        // Mark as completed in database
        console.log('📝 Marking induction as completed...');
        await completeInduction(contractorInfo.id, currentModalInduction.id);
        console.log('✅ Induction marked as completed');
        
        // Update local state
        const newCompletedIds = [...completedInductionIds, currentModalInduction.id];
        setCompletedInductionIds(newCompletedIds);
        
        // Find the next incomplete induction
        const nextIncompleteInduction = inductionQueue.find(
          ind => !newCompletedIds.includes(ind.id)
        );
        
        if (nextIncompleteInduction) {
          // Auto-open the next induction
          console.log('➡️ Opening next induction:', nextIncompleteInduction.induction_name);
          setModalAnswers({});
          await handleOpenInduction(nextIncompleteInduction);
        } else {
          // All done! Close modal and show completion message
          console.log('🎉 All inductions completed!');
          await finalizeContractorInductionStatus();
          setModalVisible(false);
          Alert.alert(
            'Success',
            standalone
              ? 'All inductions completed. You can close this page.'
              : 'All inductions completed. You can now sign in.',
            [
            {
              text: 'OK',
              onPress: () => {
                setCurrentModalInduction(null);
                setModalAnswers({});
                handleExitWithContractor();
              }
            }
          ]);
        }
      } catch (error) {
        console.error('❌ Error completing induction:', error);
        Alert.alert('Error', 'Failed to complete induction: ' + error.message);
      } finally {
        setLoading(false);
      }
    };

    const renderModalInductionQuestion = (questionNum) => {
      const questionText = currentModalInduction?.[`question_${questionNum}_text`];
      if (!questionText?.trim()) {
        return null;
      }

      const qType = currentModalInduction[`question_${questionNum}_type`] || 'single-select';
      const isSingleSelect = qType === 'single-select';
      const answerKey = `q${questionNum}`;
      const selectedAnswers = modalAnswers[answerKey] ?? (isSingleSelect ? null : []);
      const correctAnswer = currentModalInduction[`question_${questionNum}_correct_answer`];
      const options = currentModalInduction[`question_${questionNum}_options`]?.filter((opt) => opt && opt.trim()) || [];
      const questionRevealed = revealedQuestionNums.includes(questionNum);
      const containerStyle = getInductionQuestionContainerStyle({
        questionNum,
        validation: modalAnswerValidation,
        showFeedback: showModalAnswerFeedback,
        revealedQuestionNums,
        answers: modalAnswers,
        induction: currentModalInduction,
      });

      const handleOptionPress = (idx) => {
        if (isSingleSelect) {
          setModalAnswers({ ...modalAnswers, [answerKey]: idx });
          return;
        }

        const current = Array.isArray(selectedAnswers) ? [...selectedAnswers] : [];
        if (current.includes(idx)) {
          setModalAnswers({ ...modalAnswers, [answerKey]: current.filter((value) => value !== idx) });
        } else {
          current.push(idx);
          setModalAnswers({ ...modalAnswers, [answerKey]: current });
        }
      };

      return (
        <View key={questionNum} style={containerStyle}>
          <Text style={{ fontSize: 13, fontWeight: '600', color: '#374151', marginBottom: 8 }}>
            {questionText}
          </Text>
          <View style={{ gap: 6 }}>
            {options.map((option, idx) => {
              const optionStyles = getInductionOptionStyles({
                optionIndex: idx,
                selectedAnswers,
                correctAnswer,
                questionType: qType,
                showAnswerFeedback: showModalAnswerFeedback,
                questionRevealed,
              });

              return (
                <TouchableOpacity
                  key={idx}
                  onPress={() => handleOptionPress(idx)}
                  style={optionStyles.container}
                >
                  <View
                    style={{
                      width: 16,
                      height: 16,
                      borderRadius: optionStyles.isSingleSelect ? 8 : 3,
                      borderWidth: 2,
                      borderColor: optionStyles.indicatorBorderColor,
                      backgroundColor: optionStyles.indicatorBackgroundColor,
                      marginRight: 10,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {optionStyles.showIndicator && (
                      <Text style={{ color: 'white', fontSize: 10, fontWeight: 'bold' }}>
                        {optionStyles.isSingleSelect ? '•' : '✓'}
                      </Text>
                    )}
                  </View>
                  <Text style={{ color: optionStyles.textColor, fontSize: 13, flex: 1 }}>{option}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          {getQuestionValidationFeedback(questionNum, modalAnswerValidation) && (
            <Text style={{ color: '#DC2626', fontSize: 12, marginTop: 8 }}>
              {getQuestionValidationFeedback(questionNum, modalAnswerValidation)}
            </Text>
          )}
        </View>
      );
    };

    return (
      <View style={styles.container}>
        {renderHeader('Inductions', () => setStep('inductionsList'))}

        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16 }}>
          <Text style={{ fontSize: 13, color: '#6B7280', marginBottom: 16 }}>
            Progress: {completedInductionIds.length}/{inductionQueue.length} completed
          </Text>

          <View style={{ gap: 12, marginBottom: 24 }}>
            {inductionQueue
              .map(induction => {
              const isCompleted = completedInductionIds.includes(induction.id);
              const isCompulsory = compulsoryInductions.some(ind => ind.id === induction.id);
              
              return (
                <TouchableOpacity
                  key={induction.id}
                  onPress={() => !isCompleted && handleOpenInduction(induction)}
                  disabled={isCompleted}
                  style={{
                    padding: 16,
                    borderRadius: 12,
                    backgroundColor: isCompleted ? '#D1FAE5' : '#F9FAFB',
                    borderLeftWidth: 4,
                    borderLeftColor: isCompleted ? '#10B981' : (isCompulsory ? '#DC2626' : '#3B82F6'),
                    opacity: isCompleted ? 0.7 : 1,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 15, fontWeight: '600', color: '#1F2937' }}>
                        {induction.induction_name}
                      </Text>
                      {isCompulsory && (
                        <Text style={{ fontSize: 12, color: '#DC2626', marginTop: 4, fontWeight: '500' }}>
                          REQUIRED
                        </Text>
                      )}
                    </View>
                    <View style={{ marginLeft: 12 }}>
                      {isCompleted ? (
                        <Text style={{ fontSize: 20 }}>✅</Text>
                      ) : (
                        <Text style={{ fontSize: 14, color: '#9CA3AF' }}>→</Text>
                      )}
                    </View>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Show completion button ONLY when ALL inductions are done (no remaining ones) */}
          {inductionQueue.filter(ind => !completedInductionIds.includes(ind.id)).length === 0 && (
            <TouchableOpacity
              style={{ backgroundColor: '#10B981', paddingVertical: 14, paddingHorizontal: 16, borderRadius: 8, alignItems: 'center' }}
              onPress={async () => {
                if (isNewContractor === 'add-parts' && contractorInfo.id) {
                  try {
                    setLoading(true);
                    await finalizeContractorInductionStatus();
                  } catch (error) {
                    Alert.alert('Error', 'Failed to save site induction: ' + error.message);
                    return;
                  } finally {
                    setLoading(false);
                  }
                }
                handleExitWithContractor();
              }}
            >
              <Text style={{ color: 'white', fontSize: 16, fontWeight: '600' }}>
                {standalone ? 'All Inductions Complete' : 'All Inductions Complete - Sign In'}
              </Text>
            </TouchableOpacity>
          )}
        </ScrollView>

        {/* Induction Modal */}
        <Modal visible={modalVisible} animationType="slide" transparent>
          <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.7)' }}>
            <View style={{ flex: 1, backgroundColor: 'white', marginTop: 80, borderTopLeftRadius: 20, borderTopRightRadius: 20 }}>
              {currentModalInduction && (
                <>
                  {/* Header */}
                  <View style={{ padding: 16, borderBottomWidth: 1, borderBottomColor: '#E5E7EB' }}>
                    <Text style={{ fontSize: 18, fontWeight: '700', color: '#1F2937' }}>
                      {currentModalInduction.induction_name}
                    </Text>
                  </View>

                  {/* Content */}
                  <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16 }}>
                    {modalStep === 'video' && (
                      <View>
                        {/* Show PDF if available, otherwise show video */}
                        {currentModalInduction.pdf_file_url ? (
                          <>
                            <Text style={{ fontSize: 14, fontWeight: '600', color: '#1F2937', marginBottom: 12 }}>
                              📑 PDF Presentation
                            </Text>
                            {Platform.OS === 'web' ? (
                              <iframe
                                src={getPDFViewerUrl(currentModalInduction.pdf_file_url)}
                                style={{
                                  width: '100%',
                                  height: 400,
                                  border: 'none',
                                  borderRadius: 8,
                                  marginBottom: 16,
                                }}
                                title="PDF Presentation"
                              />
                            ) : (
                              <WebView
                                source={{ uri: getPDFViewerUrl(currentModalInduction.pdf_file_url) }}
                                style={{ height: 400, marginBottom: 16, borderRadius: 8 }}
                                startInLoadingState
                                renderLoading={() => <ActivityIndicator style={{ flex: 1 }} size="large" color="#3B82F6" />}
                              />
                            )}
                          </>
                        ) : currentModalInduction.video_url ? (
                          <>
                            <Text style={{ fontSize: 14, fontWeight: '600', color: '#1F2937', marginBottom: 12 }}>
                              📹 Video
                            </Text>
                            {Platform.OS === 'web' ? (
                              <iframe
                                src={getYouTubeEmbedUrl(currentModalInduction.video_url)}
                                style={{
                                  width: '100%',
                                  height: 250,
                                  borderRadius: 8,
                                  border: 'none',
                                  marginBottom: 16,
                                }}
                                allowFullScreen
                                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                              />
                            ) : (
                              <WebView
                                source={{ uri: getYouTubeEmbedUrl(currentModalInduction.video_url) }}
                                style={{ height: 250, marginBottom: 16, borderRadius: 8 }}
                                allowsFullscreenVideo
                              />
                            )}
                          </>
                        ) : (
                          <View style={{ backgroundColor: '#F9FAFB', padding: 16, borderRadius: 8, marginBottom: 16 }}>
                            <Text style={{ color: '#6B7280', textAlign: 'center' }}>No PDF or video content for this induction</Text>
                          </View>
                        )}

                        <TouchableOpacity
                          style={{ backgroundColor: '#3B82F6', paddingVertical: 12, paddingHorizontal: 16, borderRadius: 8, alignItems: 'center' }}
                          onPress={() => setModalStep(currentModalInduction.question_1_text ? 'questions' : 'complete')}
                        >
                          <Text style={{ color: 'white', fontSize: 14, fontWeight: '600' }}>
                            Next: {currentModalInduction.question_1_text ? 'Questions' : 'Complete'}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    )}

                    {modalStep === 'questions' && (
                      <View>
                        <Text style={{ fontSize: 14, fontWeight: '600', color: '#1F2937', marginBottom: 16 }}>
                          Questions
                        </Text>
                        
                        {[1, 2, 3].map(renderModalInductionQuestion)}

                        <TouchableOpacity
                          style={{ backgroundColor: '#3B82F6', paddingVertical: 12, paddingHorizontal: 16, borderRadius: 8, alignItems: 'center' }}
                          onPress={() => {
                            if (!checkInductionAnswers(currentModalInduction, modalAnswers, { showInlineErrors: true })) {
                              return;
                            }
                            setModalStep('complete');
                          }}
                        >
                          <Text style={{ color: 'white', fontSize: 14, fontWeight: '600' }}>
                            Next: Complete
                          </Text>
                        </TouchableOpacity>
                      </View>
                    )}

                    {modalStep === 'complete' && (
                      <View style={{ alignItems: 'center', justifyContent: 'center', minHeight: 200 }}>
                        <Text style={{ fontSize: 18, fontWeight: '700', color: '#10B981', marginBottom: 8 }}>✅</Text>
                        <Text style={{ fontSize: 16, fontWeight: '600', color: '#1F2937', marginBottom: 4 }}>
                          Ready to Complete?
                        </Text>
                        <Text style={{ fontSize: 13, color: '#6B7280', textAlign: 'center', marginBottom: 24 }}>
                          You've completed this induction. Click below to save.
                        </Text>

                        <TouchableOpacity
                          style={{ backgroundColor: '#10B981', paddingVertical: 12, paddingHorizontal: 20, borderRadius: 8, width: '100%', alignItems: 'center' }}
                          onPress={handleCompleteInduction}
                        >
                          <Text style={{ color: 'white', fontSize: 14, fontWeight: '600' }}>
                            Mark Complete
                          </Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </ScrollView>

                  {/* Bottom Buttons */}
                  <View style={{ padding: 16, borderTopWidth: 1, borderTopColor: '#E5E7EB', gap: 8 }}>
                    <TouchableOpacity
                      style={{ backgroundColor: '#64748B', paddingVertical: 12, paddingHorizontal: 16, borderRadius: 8, alignItems: 'center' }}
                      onPress={async () => {
                        try {
                          setLoading(true);
                          // Save current answers to this induction
                          if (currentModalInduction) {
                            const answersToSave = Object.keys(modalAnswers).length > 0 ? modalAnswers : {};
                            console.log('💾 Saving progress for later:', currentModalInduction.id, 'answers:', answersToSave);
                            try {
                              await saveInductionProgress(contractorInfo.id, currentModalInduction.id, answersToSave);
                            } catch (savErr) {
                              console.warn('⚠️ Error saving progress, but continuing:', savErr.message);
                            }
                          }
                          Alert.alert(
                            'Success',
                            standalone
                              ? 'Progress saved! Return to this same link to continue.'
                              : 'Progress saved! You can continue later.',
                            [
                            {
                              text: 'OK',
                              onPress: () => {
                                setModalVisible(false);
                                onCancel(); // Go back to kiosk
                              }
                            }
                          ]);
                        } catch (err) {
                          console.error('Save error:', err);
                          Alert.alert('Error', 'Failed to save progress: ' + err.message);
                        } finally {
                          setLoading(false);
                        }
                      }}
                      disabled={loading}
                    >
                      <Text style={{ color: 'white', fontSize: 14, fontWeight: '600' }}>
                        {loading ? 'Saving...' : 'Save for Later'}
                      </Text>
                    </TouchableOpacity>
                    
                    <TouchableOpacity
                      style={{ backgroundColor: '#F3F4F6', paddingVertical: 12, paddingHorizontal: 16, borderRadius: 8, alignItems: 'center' }}
                      onPress={() => onCancel()} 
                    >
                      <Text style={{ color: '#374151', fontSize: 14, fontWeight: '600' }}>Close</Text>
                    </TouchableOpacity>
                  </View>
                </>
              )}
            </View>
          </View>
        </Modal>
      </View>
    );
  }

  // OLD STEPS - Keep for now but will be replaced
  if (step === 'signature') {
    const isAllCompulsoryDone = compulsoryInductions.every(ind => completedInductionIds.includes(ind.id));
    
    if (!isAllCompulsoryDone) {
      return (
        <View style={styles.container}>
          <View style={{ backgroundColor: '#3B82F6', paddingVertical: 16, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 18, fontWeight: '700', color: 'white', textAlign: 'center' }}>All Required Inductions Must Be Completed</Text>
          </View>
        </View>
      );
    }

    return (
      <View style={styles.container}>
        {renderHeader('Sign & Submit', () => setStep('inductionBoard'))}

        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16 }}>
          <Text style={{ fontSize: 14, color: '#6B7280', marginBottom: 16 }}>
            All required inductions are complete. Please sign below to submit.
          </Text>

          <Text style={{ fontSize: 13, fontWeight: '600', color: '#1F2937', marginBottom: 8 }}>
            Signature
          </Text>
          <TextInput
            style={[styles.input, { minHeight: 80, paddingTop: 12 }]}
            placeholder="Type your name"
            value={signatureText}
            onChangeText={setSignatureText}
            multiline
          />

          <View style={{ gap: 8, marginTop: 24 }}>
            <TouchableOpacity
              style={{ backgroundColor: '#10B981', paddingVertical: 14, paddingHorizontal: 16, borderRadius: 8, alignItems: 'center' }}
              onPress={async () => {
                if (!signatureText.trim()) {
                  Alert.alert('Error', 'Please sign');
                  return;
                }
                
                setLoading(true);
                try {
                  const inductionExpiryYmd = getNzYmdYearsFrom(new Date(), 1);

                  await updateContractor(contractorInfo.id, {
                    induction_expiry: inductionExpiryYmd,
                    signature: signatureText,
                  });

                  setStep('complete');
                } catch (err) {
                  Alert.alert('Error', 'Failed to submit: ' + err.message);
                } finally {
                  setLoading(false);
                }
              }}
              disabled={!signatureText.trim() || loading}
            >
              <Text style={{ color: 'white', fontSize: 16, fontWeight: '600' }}>
                {loading ? 'Submitting...' : 'Submit'}
              </Text>
            </TouchableOpacity>
            
            <TouchableOpacity
              style={{
                backgroundColor: '#64748B',
                paddingHorizontal: 20,
                paddingVertical: 12,
                borderRadius: 8,
                alignItems: 'center',
              }}
              onPress={async () => {
                setLoading(true);
                try {
                  // Save progress for each completed induction without marking as complete
                  for (const completedId of completedInductionIds) {
                    const induction = inductionQueue.find(ind => ind.id === completedId);
                    if (induction && modalAnswers[completedId]) {
                      await saveInductionProgress(contractorInfo.id, induction.id, modalAnswers[completedId]);
                    }
                  }
                  Alert.alert('Success', 'Progress saved! You can continue later.');
                  setStep('inductionsList'); // Go back to list so they can exit
                } catch (err) {
                  Alert.alert('Error', 'Failed to save progress: ' + err.message);
                } finally {
                  setLoading(false);
                }
              }}
              disabled={loading}
            >
              <Text style={{ color: 'white', fontSize: 16, fontWeight: '600' }}>
                {loading ? 'Saving...' : 'Save for Later'}
              </Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </View>
    );
  }

  if (step === 'complete') {
    return (
      <View style={[styles.container, { justifyContent: 'center', alignItems: 'center' }]}>
        <Text style={{ fontSize: 32, marginBottom: 16 }}>✅</Text>
        <Text style={{ fontSize: 20, fontWeight: '700', color: '#10B981', marginBottom: 8, textAlign: 'center' }}>
          {contractorInfo.name ? `All Done, ${contractorInfo.name}!` : 'All Done!'}
        </Text>
        <Text style={{ fontSize: 14, color: '#6B7280', textAlign: 'center', marginBottom: 24 }}>
          Your inductions have been submitted successfully.
        </Text>
        <TouchableOpacity
          style={{ backgroundColor: '#3B82F6', paddingVertical: 12, paddingHorizontal: 20, borderRadius: 8 }}
          onPress={handleExitWithContractor}
        >
          <Text style={{ color: 'white', fontSize: 14, fontWeight: '600' }}>
            {standalone ? 'Close' : 'Continue to Sign In'}
          </Text>
        </TouchableOpacity>
      </View>
    );
  }

  // STEP 3: VIDEO - OLD (keeping for reference, will be removed)
  if (step === 'video') {
    const getYoutubeEmbedUrl = (url) => {
      const videoId = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([^&\n?#]+)/);
      return videoId ? `https://www.youtube.com/embed/${videoId[1]}` : null;
    };

    const embedUrl = currentInduction?.video_url ? getYoutubeEmbedUrl(currentInduction.video_url) : null;

    return (
      <View style={styles.container}>
        {renderHeader(
          currentInduction.induction_name,
          () => { setStep('inductionsList'); setCurrentInductionIndex(0); }
        )}

        <View style={{ flex: 1, backgroundColor: '#F3F4F6' }}>
          {embedUrl ? (
            Platform.OS === 'web' ? (
              <iframe
                src={embedUrl}
                style={{
                  width: '100%',
                  height: '100%',
                  border: 'none',
                }}
                allowFullScreen
                title="Induction Video"
              />
            ) : (
              <WebView
                source={{ uri: embedUrl }}
                style={{ flex: 1 }}
                javaScriptEnabled={true}
              />
            )
          ) : (
            <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
              <Text style={{ color: '#6B7280' }}>No video for this induction</Text>
            </View>
          )}
        </View>

        <View style={{ padding: 16, backgroundColor: 'white', borderTopWidth: 1, borderTopColor: '#E5E7EB' }}>
          <TouchableOpacity
            style={{ backgroundColor: '#3B82F6', paddingVertical: 14, paddingHorizontal: 16, borderRadius: 8, alignItems: 'center', marginBottom: 8 }}
            onPress={() => {
              setVideoWatched(true);
              handleVideoComplete();
            }}
          >
            <Text style={{ color: 'white', fontSize: 16, fontWeight: '600' }}>
              {hasQuestions ? 'Next: Questions' : 'Next: Signature'}
            </Text>
          </TouchableOpacity>
          {!embedUrl && (
            <Text style={{ textAlign: 'center', color: '#6B7280', fontSize: 12, marginTop: 8 }}>
              Click Next to continue
            </Text>
          )}
        </View>
      </View>
    );
  }

  // STEP 4: QUESTIONS
  if (step === 'questions') {
    const questions = [
      { num: 1, text: currentInduction.question_1_text, options: currentInduction.question_1_options?.filter(opt => opt && opt.trim()), correct: currentInduction.question_1_correct_answer, type: currentInduction.question_1_type || 'single-select' },
      { num: 2, text: currentInduction.question_2_text, options: currentInduction.question_2_options?.filter(opt => opt && opt.trim()), correct: currentInduction.question_2_correct_answer, type: currentInduction.question_2_type || 'single-select' },
      { num: 3, text: currentInduction.question_3_text, options: currentInduction.question_3_options?.filter(opt => opt && opt.trim()), correct: currentInduction.question_3_correct_answer, type: currentInduction.question_3_type || 'single-select' },
    ].filter(q => q.text?.trim());

    return (
      <View style={styles.container}>
        {renderHeader('Questions', () => setStep('video'))}

        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16 }}>
          {questions.map(q => {
            const isSingleSelect = q.type === 'single-select';
            const selectedAnswers = answers[`q${q.num}`] || (isSingleSelect ? null : []);
            const isAnswered = isSingleSelect ? selectedAnswers !== null && selectedAnswers !== undefined : Array.isArray(selectedAnswers) && selectedAnswers.length > 0;
            
            return (
              <View key={q.num} style={{ marginBottom: 24 }}>
                <Text style={{ fontSize: 14, fontWeight: '700', color: '#1F2937', marginBottom: 12 }}>
                  Q{q.num}: {q.text} {isAnswered && isSingleSelect && <Text style={{ color: '#10B981', fontSize: 12 }}>✓</Text>}
                </Text>
                {Array.isArray(q.options) && q.options.map((option, idx) => {
                  const isSelected = isSingleSelect 
                    ? selectedAnswers === idx 
                    : Array.isArray(selectedAnswers) && selectedAnswers.includes(idx);
                  
                  if (isSingleSelect) {
                    // Single-select: radio button style
                    return (
                      <TouchableOpacity
                        key={idx}
                        onPress={() => setAnswers({ ...answers, [`q${q.num}`]: idx })}
                        style={{
                          paddingVertical: 12,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          backgroundColor: isSelected ? '#E0E7FF' : '#F9FAFB',
                          marginBottom: 8,
                          borderLeftWidth: 3,
                          borderLeftColor: isSelected ? '#3B82F6' : '#E5E7EB',
                          flexDirection: 'row',
                          alignItems: 'center',
                        }}
                      >
                        <View style={{
                          width: 20,
                          height: 20,
                          borderRadius: 10,
                          borderWidth: 2,
                          borderColor: isSelected ? '#3B82F6' : '#D1D5DB',
                          backgroundColor: isSelected ? '#3B82F6' : 'white',
                          marginRight: 12,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}>
                          {isSelected && <Text style={{ color: 'white', fontSize: 12, fontWeight: 'bold' }}>•</Text>}
                        </View>
                        <Text style={{ color: '#1F2937', fontWeight: isSelected ? '600' : '400', flex: 1 }}>
                          {String.fromCharCode(65 + idx)}) {option}
                        </Text>
                      </TouchableOpacity>
                    );
                  } else {
                    // Multi-select: checkbox style
                    return (
                      <TouchableOpacity
                        key={idx}
                        onPress={() => {
                          const current = Array.isArray(selectedAnswers) ? [...selectedAnswers] : [];
                          if (current.includes(idx)) {
                            setAnswers({ ...answers, [`q${q.num}`]: current.filter(i => i !== idx) });
                          } else {
                            current.push(idx);
                            setAnswers({ ...answers, [`q${q.num}`]: current });
                          }
                        }}
                        style={{
                          paddingVertical: 12,
                          paddingHorizontal: 12,
                          borderRadius: 8,
                          backgroundColor: isSelected ? '#DCFCE7' : '#F9FAFB',
                          marginBottom: 8,
                          borderLeftWidth: 3,
                          borderLeftColor: isSelected ? '#10B981' : '#E5E7EB',
                          flexDirection: 'row',
                          alignItems: 'center',
                        }}
                      >
                        <View style={{
                          width: 20,
                          height: 20,
                          borderRadius: 4,
                          borderWidth: 2,
                          borderColor: isSelected ? '#10B981' : '#D1D5DB',
                          backgroundColor: isSelected ? '#10B981' : 'white',
                          marginRight: 12,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}>
                          {isSelected && <Text style={{ color: 'white', fontSize: 12, fontWeight: 'bold' }}>✓</Text>}
                        </View>
                        <Text style={{ color: '#1F2937', fontWeight: isSelected ? '600' : '400', flex: 1 }}>
                          {String.fromCharCode(65 + idx)}) {option}
                        </Text>
                      </TouchableOpacity>
                    );
                  }
                })}
              </View>
            );
          })}

          <TouchableOpacity style={[styles.button, { marginTop: 24 }]} onPress={handleQuestionsComplete}>
            <Text style={{ color: 'white', fontSize: 16, fontWeight: '600' }}>Next: Signature</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>
    );
  }

  // STEP 5: SIGNATURE
  if (step === 'signature') {
    return (
      <View style={styles.container}>
        {renderHeader('Confirm', () => setStep(hasQuestions ? 'questions' : 'video'))}

        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16 }}>
          <Text style={{ fontSize: 14, color: '#6B7280', marginBottom: 16 }}>
            I confirm that I have completed the {currentInduction.induction_name} induction and understand all safety procedures.
          </Text>

          <Text style={styles.label}>Your Signature</Text>
          <TextInput
            style={[styles.input, { marginBottom: 16 }]}
            placeholder="Type your full name to sign"
            value={signatureText}
            onChangeText={setSignatureText}
          />

          <TouchableOpacity
            style={[styles.button, loading && { opacity: 0.6 }]}
            disabled={loading}
            onPress={handleCompleteInduction}
          >
            <Text style={{ color: 'white', fontSize: 16, fontWeight: '600' }}>
              {currentInductionIndex < inductionQueue.length - 1 ? 'Complete & Continue' : 'Complete Induction'}
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </View>
    );
  }

  // STEP 6: COMPLETE
  if (step === 'complete') {
    return (
      <View style={[styles.container, { justifyContent: 'center', alignItems: 'center' }]}>
        <View style={{ paddingHorizontal: 16 }}>
          <Text style={{ fontSize: 32, textAlign: 'center', marginBottom: 16 }}>✓</Text>
          <Text style={{ fontSize: 24, fontWeight: '700', textAlign: 'center', color: '#10B981', marginBottom: 8 }}>
            {contractorInfo.name ? `Inductions Complete, ${contractorInfo.name}!` : 'Inductions Complete!'}
          </Text>
          <Text style={{ fontSize: 14, color: '#6B7280', textAlign: 'center', marginBottom: 24 }}>
            You have successfully completed all selected inductions.
          </Text>
          <TouchableOpacity style={styles.button} onPress={handleExitWithContractor}>
            <Text style={{ color: 'white', fontSize: 16, fontWeight: '600', textAlign: 'center' }}>
              {standalone ? 'Done' : 'Continue to Sign In'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }
}
