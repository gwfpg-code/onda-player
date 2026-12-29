import { DateTime, DurationLike } from "luxon";

import { MediaInventoryFileType, RequiredFile } from "./types";
import { ScheduleLayoutsType } from "./scheduleManager";
import { LogEntry } from "../../shared/console/ConsoleDB";
import { StatEntry } from "./stats/StatsDB";
import { OverlayLayout } from "../xmds/response/schedule/events/overlayLayout";
import { scheduleCriteriaManager } from "../../shared/scheduleCriteria/scheduleCriteriaManager";
import { geoLocationManager } from "./geoLocationManager";

export function getLayoutIds(layouts: ScheduleLayoutsType[] | OverlayLayout[]): number[] {
    return layouts.reduce((a: number[], b) => {
        return [...a, b.file];
    }, []);
}

export function mediaInventoryFileXmlString(fileObj: MediaInventoryFileType, isComplete = false) {
    let xmlString = '&lt;file ' +
        'type=&quot;' + fileObj.type + '&quot; ' +
        'id=&quot;' + fileObj.id + '&quot; ' +
        'size=&quot;' + fileObj.size + '&quot; ' +
        'md5=&quot;' + fileObj.md5 + '&quot; ' +
        'complete=&quot;' + Number(isComplete) + '&quot; ' +
        'lastChecked=&quot;' + Date.now() + '&quot;';

    // Add fileType when fileObj.type = dependency
    if (fileObj.type === 'dependency') {
        xmlString += ' fileType=&quot;' + fileObj.fileType + '&quot; ';
    }

    xmlString += '/&gt;';

    return xmlString;
}

export function getLogDate() {
    return DateTime.now().toFormat('yyyy-MM-dd HH:mm:ss');
}

export function setExpiry(duration: DurationLike) {
    return DateTime.now().plus(duration).toFormat('yyyy-MM-dd HH:mm:ss');
}

export function stringify(obj: any) {
    let cache: unknown[] | null = [];
    let str = JSON.stringify(obj, function(_key, value) {
        if (typeof value === "object" && value !== null) {
            if (cache !== null && cache.indexOf(value) !== -1) {
                // Circular reference found, discard key
                return;
            }
            // Store value in our collection
            (cache !== null) && cache.push(value);
        }
        return value;
    });
    cache = null; // reset the cache
    return str;
}

export {flatLogObj, flattenObject, unflattenObject} from '../../shared/flatten';
export type {FlattenedObject, FlattenOptions, UnflattenOptions} from '../../shared/flatten';

/**
 * Optional class registry for reconstruction.
 */
export const classRegistry = new Map<string, new () => any>();
export function registerClass(name: string, ctor: new () => any) {
  classRegistry.set(name, ctor);
}

/**
 * Escapes a value for one of the XML documents XMDS takes as a string, such as the logs or
 * the stats. That document is itself escaped into the SOAP request, so the value is escaped
 * twice: once for the document, and once for the request around it. Without this, a single
 * "&" or "<" makes the whole request invalid and the CMS rejects every entry in it. Log
 * messages are the exception, see submitLogsXmlString().
 *
 * @param value The value to include.
 * @return {string} The value, escaped twice.
 */
export function embeddedXmlValue(value: unknown): string {
  return escapeStringForXml(escapeStringForXml(String(value ?? '')));
}

export function submitLogsXmlString(log: LogEntry) {
  // The message is not escaped here: the logger (ExtendedConsole) stores it already wrapped in
  // CDATA and HTML-encoded, which is the one level of escaping this request needs. The other
  // fields are stored as they are, so they are escaped twice.
  let xmlString = '&lt;log date=&quot;' + getLogDate() + '&quot; ' +
    'category=&quot;' + embeddedXmlValue(log.category) + '&quot;&gt;' +
    '&lt;message&gt;' + log.message + '&lt;/message&gt;';

    if (log.method !== undefined && String(log.method).length > 0) {
      xmlString += '&lt;method&gt;' + embeddedXmlValue(log.method) + '&lt;/method&gt;';
    }

    if (log.scheduleId && log.scheduleId !== null) {
      xmlString += '&lt;scheduleId&gt;' + log.scheduleId + '&lt;/scheduleId&gt;';
    }

    if (log.layoutId && log.layoutId !== null) {
      xmlString += '&lt;layoutId&gt;' + log.layoutId + '&lt;/layoutId&gt;';
    }

    if (log.mediaId && log.mediaId !== null) {
      xmlString += '&lt;mediaId&gt;' + log.mediaId + '&lt;/mediaId&gt;';
    }

    // Fill in log alert fields
    if (log.eventType && log.eventType !== null) {
      xmlString += '&lt;eventType&gt;' + embeddedXmlValue(log.eventType) + '&lt;/eventType&gt;';
    }

    if (log.alertType && log.alertType !== null) {
      xmlString += '&lt;alertType&gt;' + embeddedXmlValue(log.alertType) + '&lt;/alertType&gt;';
    }

    if (log.refId && log.refId !== null) {
      xmlString += '&lt;refId&gt;' + log.refId + '&lt;/refId&gt;';
    }

    xmlString += '&lt;/log&gt;';

    return xmlString;
}

export function submitStatXmlString(statObj: StatEntry, recordGeoLocation = false) {
  let statXml = '&lt;stat ' +
    'fromdt=&quot;' + statObj.fromdt + '&quot; ' +
    'todt=&quot;' + statObj.todt + '&quot; ' +
    'type=&quot;' + statObj.type + '&quot; ' +
    'scheduleid=&quot;' + statObj.scheduleid + '&quot; ' +
    'layoutid=&quot;' + statObj.layoutid + '&quot; ' +
    'mediaid=&quot;' + statObj.mediaid + '&quot; ' +
    'count=&quot;' + statObj.count + '&quot; ' +
    'duration=&quot;' + statObj.duration + '&quot; ';

  if (statObj.tag !== null && String(statObj.tag).length > 0) {
    statXml += 'tag=&quot;' + embeddedXmlValue(statObj.tag) + '&quot; ';
  }

  if (statObj.type !== 'event') {
    const engagementTags: string[] = [];

    const activeCriteria = scheduleCriteriaManager.getActiveCriteria();
    const criteriaKeys = Object.keys(activeCriteria);
    if (criteriaKeys.length > 0) {
      let criteriaTag = '';
      for (const key of criteriaKeys) {
        const criterion = activeCriteria[key];
        if (!criterion) continue;
        criteriaTag = criteriaTag === ''
          ? 'CRITERIA|' + criterion.metric + ':' + criterion.value
          : criteriaTag + ', ' + criterion.metric + ':' + criterion.value;
      }
      if (criteriaTag !== '') {
        engagementTags.push(criteriaTag);
      }
    }

    if (recordGeoLocation) {
      const { latitude, longitude } = geoLocationManager.getCurrentLocation();
      if (latitude !== null && longitude !== null && !(latitude === 0 && longitude === 0)) {
        engagementTags.push('LOCATION:' + latitude + ':' + longitude);
      }
    }

    if (engagementTags.length > 0) {
      statXml += '&gt;' +
        '&lt;engagements&gt;' +
        engagementTags.map(tag =>
          '&lt;engagement tag=&quot;' + embeddedXmlValue(tag) + '&quot; duration=&quot;0&quot; count=&quot;1&quot;&gt;&lt;/engagement&gt;'
        ).join('') +
        '&lt;/engagements&gt;' +
        '&lt;/stat&gt;';

      return statXml;
    }
  }

  statXml += '/&gt;';

  return statXml;
}

export function getWidgetsFromRequiredFiles(files: RequiredFile[]): RequiredFile[] {
  return files.filter(file => file.type === 'widget');
}

/**
 * Escapes special characters so the string can be safely used in XML.
 *
 * @param unsafe
 */
export function escapeStringForXml(unsafe: string | null): string {
    if (!unsafe) return '';

    return unsafe
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

export const getWidgetDataKey = (widgetId: string) => `widget_${widgetId}`;

export const getDataSetDataKey = (dataSetId: string) => `dataSet_${dataSetId}`;
