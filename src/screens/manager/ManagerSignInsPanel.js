import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  TextInput,
  ActivityIndicator,
} from 'react-native';
import { searchSignInHistory } from '../../api/signIns';
import { exportSignInsCsv } from '../../utils/managerHubExport';
import {
  addDaysToYmd,
  displayToYmd,
  getNzDayRangeUtc,
  getNzWeekStartYmd,
  getNzYmd,
  ymdToDisplay,
} from '../../utils/nzDates';

const SEARCH_MODES = [
  { id: 'week', label: 'Week' },
  { id: 'date', label: 'Date' },
  { id: 'range', label: 'Date range' },
  { id: 'person', label: 'Person' },
  { id: 'company', label: 'Company' },
];

function parseDateInput(value) {
  return displayToYmd(value);
}

function formatDateTime(value) {
  if (!value) {
    return '—';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return String(value);
  }
  return date.toLocaleString('en-NZ', { timeZone: 'Pacific/Auckland' });
}

function formatDuration(minutes) {
  if (minutes == null || Number.isNaN(minutes)) {
    return '—';
  }
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return mins ? `${hours}h ${mins}m` : `${hours}h`;
}

function getDefaultWeekStartYmd() {
  return getNzWeekStartYmd(new Date());
}

function toInputDate(ymd) {
  return ymdToDisplay(ymd);
}

export default function ManagerSignInsPanel({ siteId, siteName = 'site', onBack, styles }) {
  const [mode, setMode] = useState('week');
  const [weekStartInput, setWeekStartInput] = useState(toInputDate(getDefaultWeekStartYmd()));
  const [singleDateInput, setSingleDateInput] = useState(toInputDate(getNzYmd()));
  const [rangeStartInput, setRangeStartInput] = useState('');
  const [rangeEndInput, setRangeEndInput] = useState('');
  const [personQuery, setPersonQuery] = useState('');
  const [companyQuery, setCompanyQuery] = useState('');
  const [optionalStartInput, setOptionalStartInput] = useState('');
  const [optionalEndInput, setOptionalEndInput] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [hasSearched, setHasSearched] = useState(false);

  const buildFilters = useCallback(() => {
    const filters = {};

    if (mode === 'week') {
      const weekStartYmd = parseDateInput(weekStartInput);
      if (!weekStartYmd) {
        throw new Error('Enter a valid week start date (DD/MM/YYYY)');
      }
      const weekEndYmd = addDaysToYmd(weekStartYmd, 7);
      filters.startDate = getNzDayRangeUtc(weekStartYmd).startIso;
      filters.endDate = getNzDayRangeUtc(weekEndYmd).startIso;
    } else if (mode === 'date') {
      const dayYmd = parseDateInput(singleDateInput);
      if (!dayYmd) {
        throw new Error('Enter a valid date (DD/MM/YYYY)');
      }
      const range = getNzDayRangeUtc(dayYmd);
      filters.startDate = range.startIso;
      filters.endDate = range.endIso;
    } else if (mode === 'range') {
      const startYmd = parseDateInput(rangeStartInput);
      const endYmd = parseDateInput(rangeEndInput);
      if (!startYmd || !endYmd) {
        throw new Error('Enter valid start and end dates (DD/MM/YYYY)');
      }
      filters.startDate = getNzDayRangeUtc(startYmd).startIso;
      filters.endDate = getNzDayRangeUtc(addDaysToYmd(endYmd, 1)).startIso;
    } else if (mode === 'person') {
      const q = personQuery.trim();
      if (!q) {
        throw new Error('Enter a person name to search');
      }
      filters.personQuery = q;
      const optStartYmd = parseDateInput(optionalStartInput);
      const optEndYmd = parseDateInput(optionalEndInput);
      if (optStartYmd) {
        filters.startDate = getNzDayRangeUtc(optStartYmd).startIso;
      }
      if (optEndYmd) {
        filters.endDate = getNzDayRangeUtc(addDaysToYmd(optEndYmd, 1)).startIso;
      }
    } else if (mode === 'company') {
      const q = companyQuery.trim();
      if (!q) {
        throw new Error('Enter a company name to search');
      }
      filters.companyQuery = q;
      const optStartYmd = parseDateInput(optionalStartInput);
      const optEndYmd = parseDateInput(optionalEndInput);
      if (optStartYmd) {
        filters.startDate = getNzDayRangeUtc(optStartYmd).startIso;
      }
      if (optEndYmd) {
        filters.endDate = getNzDayRangeUtc(addDaysToYmd(optEndYmd, 1)).startIso;
      }
    }

    return filters;
  }, [
    mode,
    weekStartInput,
    singleDateInput,
    rangeStartInput,
    rangeEndInput,
    personQuery,
    companyQuery,
    optionalStartInput,
    optionalEndInput,
  ]);

  const handleExport = () => {
    exportSignInsCsv({ signIns: results, siteName });
  };

  const runSearch = useCallback(async () => {
    if (!siteId) {
      return;
    }

    setLoading(true);
    setError('');
    setHasSearched(true);
    try {
      const filters = buildFilters();
      const response = await searchSignInHistory(siteId, filters);
      if (!response.success) {
        throw new Error(response.error || 'Search failed');
      }
      setResults(response.data || []);
    } catch (searchError) {
      setResults([]);
      setError(searchError?.message || 'Search failed');
    } finally {
      setLoading(false);
    }
  }, [buildFilters, siteId]);

  useEffect(() => {
    if (siteId) {
      runSearch();
    } else {
      setResults([]);
    }
  }, [siteId]);

  const modeHint = useMemo(() => {
    if (mode === 'week') {
      return 'Week of (Monday): DD/MM/YYYY';
    }
    if (mode === 'date') {
      return 'Single day: DD/MM/YYYY';
    }
    if (mode === 'range') {
      return 'From and to: DD/MM/YYYY';
    }
    if (mode === 'person') {
      return 'Matches visitor or contractor name. Optional date range below.';
    }
    return 'Matches visitor or contractor company. Optional date range below.';
  }, [mode]);

  if (!siteId) {
    return (
      <View style={{ flex: 1, backgroundColor: '#F9FAFB' }}>
        <View style={styles.header}>
          <TouchableOpacity onPress={onBack}>
            <Text style={styles.backButton}>←</Text>
          </TouchableOpacity>
          <Text style={styles.title}>Sign-in History</Text>
          <View style={{ width: 52 }} />
        </View>
        <View style={{ padding: 24 }}>
          <Text style={{ color: '#6B7280' }}>Select a site to search sign-in history.</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: '#F9FAFB' }}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack}>
          <Text style={styles.backButton}>←</Text>
        </TouchableOpacity>
        <Text style={styles.title}>Sign-in History</Text>
        <TouchableOpacity
          onPress={handleExport}
          disabled={loading || results.length === 0}
          style={{
            flexShrink: 0,
            paddingHorizontal: 10,
            paddingVertical: 6,
            backgroundColor: '#FFFFFF',
            borderRadius: 6,
            opacity: loading || results.length === 0 ? 0.5 : 1,
          }}
        >
          <Text style={{ color: '#2563EB', fontWeight: '700', fontSize: 12 }}>Export CSV</Text>
        </TouchableOpacity>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 48, marginTop: 12 }}>
        <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 16 }}>
          {SEARCH_MODES.map((item) => {
            const active = mode === item.id;
            return (
              <TouchableOpacity
                key={item.id}
                onPress={() => setMode(item.id)}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: 8,
                  backgroundColor: active ? '#2563EB' : '#E5E7EB',
                }}
              >
                <Text style={{ color: active ? '#FFFFFF' : '#374151', fontWeight: '600' }}>
                  {item.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </ScrollView>

      <View style={{ padding: 16, gap: 10 }}>
        <Text style={{ color: '#6B7280', fontSize: 13 }}>{modeHint}</Text>

        {mode === 'week' && (
          <TextInput
            value={weekStartInput}
            onChangeText={setWeekStartInput}
            placeholder="DD/MM/YYYY"
            style={inputStyle}
          />
        )}

        {mode === 'date' && (
          <TextInput
            value={singleDateInput}
            onChangeText={setSingleDateInput}
            placeholder="DD/MM/YYYY"
            style={inputStyle}
          />
        )}

        {mode === 'range' && (
          <View style={{ gap: 8 }}>
            <TextInput value={rangeStartInput} onChangeText={setRangeStartInput} placeholder="From DD/MM/YYYY" style={inputStyle} />
            <TextInput value={rangeEndInput} onChangeText={setRangeEndInput} placeholder="To DD/MM/YYYY" style={inputStyle} />
          </View>
        )}

        {mode === 'person' && (
          <View style={{ gap: 8 }}>
            <TextInput value={personQuery} onChangeText={setPersonQuery} placeholder="Person name" style={inputStyle} />
            <TextInput value={optionalStartInput} onChangeText={setOptionalStartInput} placeholder="Optional from DD/MM/YYYY" style={inputStyle} />
            <TextInput value={optionalEndInput} onChangeText={setOptionalEndInput} placeholder="Optional to DD/MM/YYYY" style={inputStyle} />
          </View>
        )}

        {mode === 'company' && (
          <View style={{ gap: 8 }}>
            <TextInput value={companyQuery} onChangeText={setCompanyQuery} placeholder="Company name" style={inputStyle} />
            <TextInput value={optionalStartInput} onChangeText={setOptionalStartInput} placeholder="Optional from DD/MM/YYYY" style={inputStyle} />
            <TextInput value={optionalEndInput} onChangeText={setOptionalEndInput} placeholder="Optional to DD/MM/YYYY" style={inputStyle} />
          </View>
        )}

        <View style={{ flexDirection: 'row', gap: 10 }}>
          <TouchableOpacity
            onPress={runSearch}
            style={{
              flex: 1,
              backgroundColor: '#2563EB',
              paddingVertical: 12,
              borderRadius: 8,
              alignItems: 'center',
            }}
          >
            <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>Search</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={handleExport}
            disabled={loading || results.length === 0}
            style={{
              flex: 1,
              backgroundColor: '#FFFFFF',
              borderWidth: 2,
              borderColor: '#2563EB',
              paddingVertical: 12,
              borderRadius: 8,
              alignItems: 'center',
              opacity: loading || results.length === 0 ? 0.5 : 1,
            }}
          >
            <Text style={{ color: '#2563EB', fontWeight: '700' }}>Export CSV</Text>
          </TouchableOpacity>
        </View>
        {hasSearched && results.length > 0 ? (
          <Text style={{ color: '#374151', fontSize: 13, fontWeight: '600' }}>
            {results.length} sign-in{results.length === 1 ? '' : 's'} in this list — use Export CSV to download
          </Text>
        ) : null}
      </View>

      {loading ? (
        <View style={{ padding: 24, alignItems: 'center' }}>
          <ActivityIndicator color="#2563EB" />
        </View>
      ) : error ? (
        <View style={{ paddingHorizontal: 16 }}>
          <Text style={{ color: '#B91C1C' }}>{error}</Text>
        </View>
      ) : hasSearched && results.length === 0 ? (
        <View style={{ paddingHorizontal: 16 }}>
          <Text style={{ color: '#6B7280' }}>No sign-ins found for this search.</Text>
        </View>
      ) : (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}>
          {results.map((row) => (
            <View
              key={row.id}
              style={{
                backgroundColor: '#FFFFFF',
                borderWidth: 1,
                borderColor: '#E5E7EB',
                borderRadius: 8,
                padding: 12,
                marginBottom: 10,
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <Text style={{ fontWeight: '700', color: '#111827', flex: 1 }}>{row.displayName}</Text>
                <Text style={{ color: '#6B7280', fontSize: 12 }}>{row.personType}</Text>
              </View>
              {row.displayCompany ? (
                <Text style={{ color: '#4B5563', marginTop: 4 }}>{row.displayCompany}</Text>
              ) : null}
              <Text style={{ color: '#6B7280', marginTop: 6, fontSize: 13 }}>
                In: {formatDateTime(row.check_in_time)}
              </Text>
              <Text style={{ color: '#6B7280', fontSize: 13 }}>
                Out: {row.check_out_time ? formatDateTime(row.check_out_time) : 'Still on site'}
              </Text>
              <Text style={{ color: '#6B7280', fontSize: 13 }}>
                Duration: {formatDuration(row.duration_minutes)}
              </Text>
              {row.visiting_person_name ? (
                <Text style={{ color: '#6B7280', fontSize: 13 }}>
                  Visiting: {row.visiting_person_name}
                </Text>
              ) : null}
            </View>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const inputStyle = {
  borderWidth: 1,
  borderColor: '#D1D5DB',
  borderRadius: 8,
  paddingHorizontal: 12,
  paddingVertical: 10,
  backgroundColor: '#FFFFFF',
};
