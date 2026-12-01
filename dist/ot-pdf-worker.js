'use strict';

importScripts('ot-pdf.js?v=13');

self.onmessage = async ({data}) => {
  try {
    const pdf = await self.createOtPdf(data.report, data.metadata, stage => {
      self.postMessage({type: 'progress', stage});
    });
    const buffer = await pdf.arrayBuffer();
    self.postMessage({type: 'complete', buffer}, [buffer]);
  } catch {
    self.postMessage({type: 'error'});
  }
};

self.postMessage({type: 'ready'});
