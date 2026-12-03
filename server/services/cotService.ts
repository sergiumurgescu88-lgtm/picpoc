import { CONFIG } from '../config/env.js';

export interface COTGroup {
  long: number;
  short: number;
  net: number;
  net_change: number;
  pct_long?: number;
  cot_index_26w?: number;
  cot_index_52w?: number;
  cot_index_3y?: number;
  zscore_26w?: number;
  zscore_52w?: number;
}

export interface COTReport {
  cftc_code: string;
  market_name: string;
  exchange: string;
  report_date: string;
  table: 'legacy' | 'tff' | 'disaggregated';
  non_commercial?: COTGroup;
  commercial?: COTGroup;
  managed_money?: COTGroup;
  producer_merchant?: COTGroup;
  swap_dealer?: COTGroup;
  small_traders?: COTGroup;
  open_interest: number;
}

export interface COTInterpretation {
  label: 'EXTREME_BEARISH' | 'BEARISH' | 'NEUTRAL' | 'BULLISH' | 'EXTREME_BULLISH';
  labelText: string;
  description: string;
  signal: 'BUY' | 'SELL' | 'NEUTRAL';
}

const COTDATA_API_KEY = process.env.COTDATA_API_KEY || '';
const COTDATA_BASE_URL = 'https://www.cotdata.net/api/cot';

function getCOTInterpretation(cotIndex: number): COTInterpretation {
  if (cotIndex <= 20) {
    return {
      label: 'EXTREME_BEARISH',
      labelText: 'Extrem Bearish',
      description: 'Speculatorii sunt la minim istoric - posibil reversal bullish',
      signal: 'BUY',
    };
  } else if (cotIndex <= 40) {
    return {
      label: 'BEARISH',
      labelText: 'Bearish',
      description: 'Poziționare bearish moderată',
      signal: 'NEUTRAL',
    };
  } else if (cotIndex <= 60) {
    return {
      label: 'NEUTRAL',
      labelText: 'Neutral',
      description: 'Poziționare echilibrată',
      signal: 'NEUTRAL',
    };
  } else if (cotIndex <= 80) {
    return {
      label: 'BULLISH',
      labelText: 'Bullish',
      description: 'Poziționare bullish moderată',
      signal: 'NEUTRAL',
    };
  } else {
    return {
      label: 'EXTREME_BULLISH',
      labelText: 'Extrem Bullish',
      description: 'Speculatorii sunt la maxim istoric - posibil reversal bearish',
      signal: 'SELL',
    };
  }
}

export class COTService {
  private cached: Map<string, { data: COTReport; expiresAt: number }> = new Map();

  public async getCOTReport(instrument: string, table: 'legacy' | 'disaggregated' = 'disaggregated'): Promise<COTReport | null> {
    const cacheKey = `${instrument}_${table}`;
    const now = Date.now();
    
    const cached = this.cached.get(cacheKey);
    if (cached && now < cached.expiresAt) {
      return cached.data;
    }

    if (!COTDATA_API_KEY) {
      console.warn('[COTService] API key missing');
      return null;
    }

    try {
      const url = `${COTDATA_BASE_URL}?instrument=${instrument}&table=${table}`;
      const res = await fetch(url, {
        headers: {
          'Authorization': `Bearer ${COTDATA_API_KEY}`,
        },
      });

      if (!res.ok) {
        throw new Error(`COT API HTTP ${res.status}`);
      }

      const data = await res.json() as COTReport;
      
      this.cached.set(cacheKey, {
        data,
        expiresAt: now + 24 * 60 * 60 * 1000,
      });

      console.log(`[COTService] ✅ Loaded COT data for ${data.market_name} (${table})`);
      return data;
    } catch (error) {
      console.error('[COTService] Error:', error);
      return null;
    }
  }

  public async getGoldCOT(): Promise<{ report: COTReport | null; interpretation: COTInterpretation | null }> {
    const report = await this.getCOTReport('088691', 'disaggregated');
    
    if (!report || !report.managed_money) {
      return { report: null, interpretation: null };
    }

    const cotIndex = report.managed_money.cot_index_26w || 50;
    const interpretation = getCOTInterpretation(cotIndex);

    return { report, interpretation };
  }

  public async getSilverCOT(): Promise<{ report: COTReport | null; interpretation: COTInterpretation | null }> {
    const report = await this.getCOTReport('084691', 'disaggregated');
    
    if (!report || !report.managed_money) {
      return { report: null, interpretation: null };
    }

    const cotIndex = report.managed_money.cot_index_26w || 50;
    const interpretation = getCOTInterpretation(cotIndex);

    return { report, interpretation };
  }
}

export const cotService = new COTService();
