// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const config = require("../../../config");
const { logger } = config;

const callerNumbers = (from, callerPn) =>
  [from, callerPn].filter(Boolean).map((jid) => jid.split("@")[0].split(":")[0]);

function isAllowedCaller(from, callerPn) {
  const allowedCallers = config.ALLOWED_CALLS
    ? config.ALLOWED_CALLS.split(",").map((num) => num.trim()).filter(Boolean)
    : [];
  const numbers = callerNumbers(from, callerPn);
  return allowedCallers.some((allowed) => numbers.some((num) => num.includes(allowed)));
}

const willReject = (from, callerPn) => config.REJECT_CALLS === true && !isAllowedCaller(from, callerPn);

// "number/lid@lid" entries, an offer may carry only the lid
const voicemailExcluded = () =>
  String(config.CALL_VOICEMAIL_EXCLUDED || "")
    .split(",")
    .map((entry) => entry.split("/").map((id) => id.trim().replace(/^\+/, "")).filter(Boolean))
    .filter((ids) => ids.length);

function isVoicemailExcluded(from, callerPn) {
  const numbers = callerNumbers(from, callerPn);
  return voicemailExcluded().some((ids) => callerNumbers(...ids).some((id) => numbers.includes(id)));
}

const voicemailTakes = (from, callerPn) =>
  config.CALL_VOICEMAIL === true && !willReject(from, callerPn) && !isVoicemailExcluded(from, callerPn);

async function handleCall(bot, callUpdate) {
  try {
    logger.info({ session: bot.sessionId }, `Incoming call.`);
    if (config.REJECT_CALLS === true) {
      const _call = callUpdate[0];
      if (_call && _call.status === "offer" && !_call.offline) {
        const callerNumber = callerNumbers(_call.from, _call.callerPn)[0] || "";

        if (!isAllowedCaller(_call.from, _call.callerPn)) {
          await bot.sock.rejectCall(_call.id, _call.from).catch((rejectError) => {
            logger.warn(
              { session: bot.sessionId, callId: _call.id, err: rejectError?.message },
              `Failed to reject call`,
            );
          });
          logger.info(
            {
              session: bot.sessionId,
              callId: _call.id,
              caller: callerNumber,
            },
            `Call rejected from non-allowed caller`,
          );

          if (
            config.CALL_REJECT_MESSAGE &&
            config.CALL_REJECT_MESSAGE.trim()
          ) {
            try {
              await bot.sock.sendMessage(_call.from, {
                text: config.CALL_REJECT_MESSAGE,
              });
              logger.info(
                { session: bot.sessionId, caller: callerNumber },
                `Sent call rejection message`,
              );
            } catch (msgError) {
              logger.error(
                {
                  session: bot.sessionId,
                  caller: callerNumber,
                  err: msgError,
                },
                `Failed to send call rejection message`,
              );
            }
          }
        } else {
          logger.info(
            {
              session: bot.sessionId,
              callId: _call.id,
              caller: callerNumber,
            },
            `Call allowed from whitelisted caller`,
          );
        }
      }
    }
  } catch (error) {
    logger.error(
      { session: bot.sessionId, err: error },
      `Error handling call`,
    );
  }
}

module.exports = { handleCall, isAllowedCaller, willReject, voicemailExcluded, voicemailTakes };
