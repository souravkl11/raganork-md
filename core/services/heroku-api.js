// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const axios = require("axios");

const TEMPLATE_URL = "https://github.com/ryzenxplodd-debug/frosty-willow-384/archive/refs/heads/main.tar.gz";

async function deployHeroku(appName, apiKey) {
  try {
    const { data } = await axios.post(
      `https://api.heroku.com/apps/${encodeURIComponent(appName)}/builds`,
      { source_blob: { url: TEMPLATE_URL } },
      {
        timeout: 30000,
        headers: {
          Accept: "application/vnd.heroku+json; version=3",
          Authorization: `Bearer ${apiKey}`,
        },
      },
    );
    console.log(`Heroku build started: ${data.id}`);
  } catch (err) {
    throw new Error(err.response?.data?.message || (err.response ? `HTTP ${err.response.status}` : err.message));
  }
}

module.exports = deployHeroku;
