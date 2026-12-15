(() => {
    const ESC = window.ESC = window.ESC || {};
    const { state, utils } = ESC;

    const geographicalBlocks = {
        Nordic: ['Denmark', 'Finland', 'Iceland', 'Norway', 'Sweden'],
        Baltic: ['Estonia', 'Latvia', 'Lithuania'],
        Balkans: ['Albania', 'Bosnia & Herz.', 'Bosnia and Herzegovina', 'Bulgaria', 'Croatia', 'Greece', 'Montenegro', 'North Macedonia', 'Serbia', 'Slovenia'],
        PostSoviet: ['Armenia', 'Azerbaijan', 'Belarus', 'Georgia', 'Kazakhstan', 'Moldova', 'Russia', 'Ukraine'],
        Western: ['Austria', 'Belgium', 'France', 'Germany', 'Luxembourg', 'Netherlands', 'Switzerland'],
        Mediterranean: ['Cyprus', 'Greece', 'Israel', 'Italy', 'Malta', 'Portugal', 'San Marino', 'Spain'],
        British: ['Ireland', 'United Kingdom'],
        EasternEU: ['Czechia', 'Hungary', 'Poland', 'Romania', 'Slovakia']
    };

    const culturalGroups = {
        Slavic: ['Belarus', 'Bosnia & Herz.', 'Bosnia and Herzegovina', 'Bulgaria', 'Croatia', 'Czechia', 'North Macedonia', 'Poland', 'Russia', 'Serbia', 'Slovakia', 'Slovenia', 'Ukraine'],
        Romance: ['Andorra', 'France', 'Italy', 'Monaco', 'Portugal', 'Romania', 'San Marino', 'Spain'],
        Germanic: ['Austria', 'Belgium', 'Germany', 'Liechtenstein', 'Luxembourg', 'Netherlands', 'Switzerland'],
        Turkic: ['Azerbaijan', 'Kazakhstan', 'Turkey'],
        Greek: ['Cyprus', 'Greece']
    };

    function calculateGenreBonus(selectedCountries) {
        const genreCounts = {};
        state.genres.forEach(genre => { genreCounts[genre] = 0; });

        selectedCountries.forEach(country => {
            if (genreCounts[country.genre] !== undefined) {
                genreCounts[country.genre]++;
            }
        });

        const totalCountries = selectedCountries.length || 1;
        const genreBonuses = {};
        Object.entries(genreCounts).forEach(([genre, count]) => {
            const percentage = count / totalCountries;
            // Lower odds = better: rare genres get a slight boost (0.97), saturated genres a slight penalty (up to 1.03)
            genreBonuses[genre] = Math.min(1.03, 0.97 + (percentage * 0.12));
        });
        return genreBonuses;
    }

    function calculateWeight(odds) {
        const base = Math.max(1, Math.min(odds, 500));
        return Math.max(1, Math.round(100000 / (Math.pow(base, 1.5) + 100)));
    }

    function getGeographicalBonus(voter, receiver) {
        for (const countries of Object.values(geographicalBlocks)) {
            if (countries.includes(voter) && countries.includes(receiver)) {
                return 1.4;
            }
        }
        return 1.0;
    }

    function getCulturalBonus(voter, receiver) {
        for (const countries of Object.values(culturalGroups)) {
            if (countries.includes(voter) && countries.includes(receiver)) {
                return 1.25;
            }
        }
        return 1.0;
    }

    function getLanguageBonus(receiverLanguage, isJury) {
        if (receiverLanguage === 'English') {
            return isJury ? 1.15 : 1.25;
        }
        if (receiverLanguage === 'Native') {
            return isJury ? 0.95 : 1.05;
        }
        if (['French', 'Italian', 'Spanish'].includes(receiverLanguage)) {
            return isJury ? 1.05 : 1.10;
        }
        return 1.0;
    }

    function getQualitySpreadBonus(receiverOdds, isJury) {
        if (receiverOdds < 50) {
            return isJury ? 1.3 : 1.2;
        }
        if (receiverOdds < 100) {
            return isJury ? 1.15 : 1.1;
        }
        return 1.0;
    }

    function calculateRealisticWeight(voter, receiver, oddsType, isJury, results) {
        const receiverData = results ? results[receiver.name] : null;
        const baseOdds = receiverData ? receiverData[oddsType] : receiver[oddsType];
        let weight = calculateWeight(baseOdds);

        const geoBonus = getGeographicalBonus(voter, receiver.name);
        const geoEffect = isJury ? Math.pow(geoBonus, 0.6) : geoBonus;

        const culturalBonus = getCulturalBonus(voter, receiver.name);
        const culturalEffect = isJury ? Math.pow(culturalBonus, 0.7) : culturalBonus;

        const receiverLanguage = receiverData ? receiverData.language : (receiver.language || '');
        const langBonus = getLanguageBonus(receiverLanguage, isJury);
        const qualityBonus = getQualitySpreadBonus(baseOdds, isJury);

        const randomFactor = isJury
            ? 0.85 + Math.random() * 0.3
            : 0.7 + Math.random() * 0.6;

        let totalMultiplier = geoEffect * culturalEffect * langBonus * qualityBonus * randomFactor;
        totalMultiplier = Math.max(0.4, Math.min(2.5, totalMultiplier));

        weight *= totalMultiplier;
        if (!isJury && baseOdds > 150) {
            weight *= 0.8;
        }

        return Math.max(1, Math.round(weight));
    }

    function createWeightedCountries(availableCountries, oddsType, voter = null, isJury = false, results = null) {
        const weights = availableCountries.map(country => {
            const odds = results && results[country.name] ? results[country.name][oddsType] : country[oddsType];
            const weight = voter
                ? calculateRealisticWeight(voter, country, oddsType, isJury, results)
                : calculateWeight(odds);
            return { country: country.name, weight };
        });

        const totalWeight = weights.reduce((sum, item) => sum + item.weight, 0) || 1;
        const scaleFactor = 10000 / totalWeight;

        return weights.map(item => ({
            country: item.country,
            weight: Math.max(1, Math.round(item.weight * scaleFactor))
        }));
    }

    function selectVotingCountries(weightedCountries, maxCount = 10) {
        const selectedCountries = [];
        let pool = [...weightedCountries];

        for (let i = 0; i < maxCount; i++) {
            if (pool.length === 0) break;

            const totalWeight = pool.reduce((sum, country) => sum + country.weight, 0);
            let randomWeight = Math.random() * totalWeight;
            let selectedCountry = null;

            for (const country of pool) {
                randomWeight -= country.weight;
                if (randomWeight <= 0) {
                    selectedCountry = country.country;
                    break;
                }
            }

            if (!selectedCountry) {
                const fallback = pool[Math.floor(Math.random() * pool.length)];
                if (!fallback) break;
                selectedCountry = fallback.country;
            }

            selectedCountries.push(selectedCountry);
            pool = pool.filter(c => c.country !== selectedCountry);
        }

        return selectedCountries;
    }

    function selectBallotWithOverrides(availableCountries, oddsType, voter, isJury, results, overridePicks) {
        const slotCount = Math.min(10, availableCountries.length);
        const availableSet = new Set(availableCountries.map(c => c.name));
        const slots = Array(slotCount).fill(null);
        const used = new Set();

        if (Array.isArray(overridePicks)) {
            for (let i = 0; i < slotCount; i++) {
                const pick = overridePicks[i];
                if (pick && availableSet.has(pick) && !used.has(pick)) {
                    slots[i] = pick;
                    used.add(pick);
                }
            }
        }

        const emptySlots = slots.filter(s => s === null).length;
        if (emptySlots > 0) {
            const remainingCountries = availableCountries.filter(c => !used.has(c.name));
            const weighted = createWeightedCountries(remainingCountries, oddsType, voter, isJury, results);
            const randomFill = selectVotingCountries(weighted, emptySlots);
            let fillIdx = 0;
            for (let i = 0; i < slotCount; i++) {
                if (slots[i] === null && fillIdx < randomFill.length) {
                    slots[i] = randomFill[fillIdx++];
                }
            }
        }

        return slots.filter(Boolean);
    }

    function getRunningOrderFactor(slotIndex, totalCount) {
        if (totalCount < 4) return 1.0;
        const slotNumber = slotIndex + 1;
        if (slotNumber === 2) return 1.08; // Classic "death slot #2"
        const ratio = slotIndex / (totalCount - 1);
        if (ratio < 0.25) return 1.04;
        if (ratio >= 0.75) return 0.92; // Late "pimp slots"
        return 1.0;
    }

    function tiebreaker(a, b, previousOrder) {
        const totalA = a.juryTotal + a.teleTotal;
        const totalB = b.juryTotal + b.teleTotal;
        if (totalA !== totalB) return totalB - totalA;

        if (a.teleTotal !== b.teleTotal) return b.teleTotal - a.teleTotal;
        if (a.juryTotal !== b.juryTotal) return b.juryTotal - a.juryTotal;

        const aTeleRecv = Object.values(a.teleVotesReceived || {});
        const bTeleRecv = Object.values(b.teleVotesReceived || {});
        const aCountriesVoted = aTeleRecv.filter(v => v > 0).length;
        const bCountriesVoted = bTeleRecv.filter(v => v > 0).length;
        if (aCountriesVoted !== bCountriesVoted) return bCountriesVoted - aCountriesVoted;

        const escPoints = [12, 10, 8, 7, 6, 5, 4, 3, 2, 1];
        for (const point of escPoints) {
            const aCount = aTeleRecv.filter(v => v === point).length;
            const bCount = bTeleRecv.filter(v => v === point).length;
            if (aCount !== bCount) return bCount - aCount;
        }

        const aJuryRecv = Object.values(a.juryVotesReceived || {});
        const bJuryRecv = Object.values(b.juryVotesReceived || {});
        for (const point of escPoints) {
            const aCount = aJuryRecv.filter(v => v === point).length;
            const bCount = bJuryRecv.filter(v => v === point).length;
            if (aCount !== bCount) return bCount - aCount;
        }

        if (previousOrder && a && b && a.name && b.name) {
            return previousOrder.indexOf(a.name) - previousOrder.indexOf(b.name);
        }
        return 0;
    }

    function generateVotingResults(countries, votingCountries = null, genreBonuses = {}, options = {}) {
        const results = {};
        const baseVoters = votingCountries ? [...votingCountries] : [...countries];

        // Optional Rest of the World (televote-only non-competing voter)
        if (state.includeROTW && !baseVoters.some(v => v.name === 'Rest of the World')) {
            baseVoters.push({
                name: 'Rest of the World',
                juryOdds: 100,
                teleOdds: 100,
                isAQ: false,
                televoteOnly: true,
                genre: '',
                scenography: ''
            });
        }

        // Optional Guest Player Vote ("Your Vote")
        const pv = state.playerVote || {};
        const isGuestVoter = Boolean(pv.enabled && pv.voteAs === '__GUEST__');
        if (isGuestVoter && !baseVoters.some(v => v.name === 'Your Vote')) {
            baseVoters.push({
                name: 'Your Vote',
                juryOdds: 100,
                teleOdds: 100,
                isAQ: false,
                televoteOnly: pv.mode === 'tele',
                juryOnly: pv.mode === 'jury',
                isGuestPlayer: true,
                genre: '',
                scenography: ''
            });
        }

        // Optional Running Order for competing countries
        const runningOrderMap = {};
        if (state.simulateRunningOrder) {
            const drawnOrder = utils.shuffleArray(countries.map(c => c.name));
            drawnOrder.forEach((name, idx) => {
                runningOrderMap[name] = idx + 1;
            });
        }

        const competingSet = new Set(countries.map(c => c.name));
        const voterMap = {};
        baseVoters.forEach(c => { voterMap[c.name] = c; });

        baseVoters.forEach(country => {
            const genreBonus = genreBonuses[country.genre] || 1;
            const rawGenreLike = state.genreLikeability[country.genre];
            const genreLikeVal = (typeof rawGenreLike === 'number' && rawGenreLike >= 1 && rawGenreLike <= 5) ? rawGenreLike : 3;

            const rawScenoLike = country.scenography ? state.scenographyLikeability[country.scenography] : undefined;
            const scenoLikeVal = (typeof rawScenoLike === 'number' && rawScenoLike >= 1 && rawScenoLike <= 5) ? rawScenoLike : 3;

            const genreLikeFactor = (7 - genreLikeVal) / 4;
            const scenoLikeFactor = (7 - scenoLikeVal) / 4;

            const genreEffect = (genreBonus - 1) * 0.4 + 1;
            const likeEffect = (genreLikeFactor - 1) * 0.6 + 1;
            const scenoEffect = (scenoLikeFactor - 1) * 0.4 + 1;

            const roNum = runningOrderMap[country.name] || null;
            const roEffect = roNum ? getRunningOrderFactor(roNum - 1, countries.length) : 1.0;

            const adjustedJuryOdds = Math.max(1, Math.round(country.juryOdds * genreEffect * likeEffect * scenoEffect * roEffect));
            const adjustedTeleOdds = Math.max(1, Math.round(country.teleOdds * genreEffect * likeEffect * scenoEffect * roEffect));

            results[country.name] = {
                name: country.name,
                juryTotal: 0,
                teleTotal: 0,
                juryVotesGiven: {},
                teleVotesGiven: {},
                juryVotesReceived: {},
                teleVotesReceived: {},
                juryOdds: adjustedJuryOdds,
                teleOdds: adjustedTeleOdds,
                baseJuryOdds: country.juryOdds,
                baseTeleOdds: country.teleOdds,
                runningOrder: roNum,
                juryPlacement: 0,
                telePlacement: 0,
                isAQ: Boolean(country.isAQ),
                isCompeting: competingSet.has(country.name),
                genre: country.genre,
                scenography: country.scenography || 'Minimal',
                songTitle: country.songTitle || '',
                artistName: country.artistName || '',
                language: country.language || ''
            };
        });

        const points = [12, 10, 8, 7, 6, 5, 4, 3, 2, 1];
        const votingOrder = utils.shuffleArray(baseVoters.map(c => c.name));
        const isSemiFinal = Boolean(options && options.isSemiFinal);
        const hasJury = state.selectedVotingSystem === 'current' || !isSemiFinal;

        votingOrder.forEach(voter => {
            const voterMeta = voterMap[voter];
            const availableCountries = countries.filter(c => c.name !== voter);
            const isTargetPlayer = Boolean(
                pv.enabled && (
                    (pv.voteAs === '__GUEST__' && voter === 'Your Vote') ||
                    (pv.voteAs === voter)
                )
            );

            // Televoting
            if (!voterMeta?.juryOnly) {
                let teleVotedCountries;
                if (isTargetPlayer && (pv.mode === 'both' || pv.mode === 'tele')) {
                    teleVotedCountries = selectBallotWithOverrides(
                        availableCountries, 'teleOdds', voter, false, results, pv.tele
                    );
                } else {
                    const teleWeighted = createWeightedCountries(availableCountries, 'teleOdds', voter, false, results);
                    teleVotedCountries = selectVotingCountries(teleWeighted);
                }

                teleVotedCountries.forEach((country, index) => {
                    const pts = points[index];
                    results[voter].teleVotesGiven[country] = pts;
                    results[country].teleVotesReceived[voter] = pts;
                    results[country].teleTotal += pts;
                });
            }

            // Jury voting (ROTW and tele-only guest voter skip jury)
            if (hasJury && !voterMeta?.televoteOnly) {
                let juryVotedCountries;
                if (isTargetPlayer && (pv.mode === 'both' || pv.mode === 'jury')) {
                    juryVotedCountries = selectBallotWithOverrides(
                        availableCountries, 'juryOdds', voter, true, results, pv.jury
                    );
                } else {
                    const juryWeighted = createWeightedCountries(availableCountries, 'juryOdds', voter, true, results);
                    juryVotedCountries = selectVotingCountries(juryWeighted);
                }

                juryVotedCountries.forEach((country, index) => {
                    const pts = points[index];
                    results[voter].juryVotesGiven[country] = pts;
                    results[country].juryVotesReceived[voter] = pts;
                    results[country].juryTotal += pts;
                });
            }
        });

        const competing = Object.keys(results).filter(c => results[c].isCompeting);
        const sortedTele = [...competing].sort((a, b) => {
            if (results[b].teleTotal !== results[a].teleTotal) {
                return results[b].teleTotal - results[a].teleTotal;
            }
            return tiebreaker(results[a], results[b]);
        });
        sortedTele.forEach((country, index) => {
            results[country].telePlacement = index + 1;
        });

        if (hasJury) {
            const sortedJury = [...competing].sort((a, b) => {
                if (results[b].juryTotal !== results[a].juryTotal) {
                    return results[b].juryTotal - results[a].juryTotal;
                }
                return tiebreaker(results[a], results[b]);
            });
            sortedJury.forEach((country, index) => {
                results[country].juryPlacement = index + 1;
            });
        }

        return { results, votingOrder };
    }

    function getQualifiers(results, count) {
        const sortedCountries = Object.entries(results)
            .filter(([, data]) => data.isCompeting)
            .sort((a, b) => {
                if (state.selectedVotingSystem === 'current') {
                    const totalA = a[1].juryTotal + a[1].teleTotal;
                    const totalB = b[1].juryTotal + b[1].teleTotal;
                    if (totalA !== totalB) return totalB - totalA;
                }
                if (b[1].teleTotal !== a[1].teleTotal) return b[1].teleTotal - a[1].teleTotal;
                return tiebreaker(a[1], b[1]);
            });

        return sortedCountries.slice(0, count).map(([name, data]) => ({
            name,
            juryOdds: data.baseJuryOdds ?? data.juryOdds,
            teleOdds: data.baseTeleOdds ?? data.teleOdds,
            genre: data.genre,
            scenography: data.scenography || 'Minimal',
            songTitle: data.songTitle || '',
            artistName: data.artistName || '',
            language: data.language || '',
            isAQ: false
        }));
    }

    function runContest(countries, genreBonuses) {
        if (countries.length <= 26) {
            return generateVotingResults(countries, null, genreBonuses);
        }

        const autoQualifiers = countries.filter(c => c.isAQ).slice(0, 10);
        const remainingCountries = countries.filter(c => !c.isAQ);

        const shuffledCountries = utils.shuffleArray(remainingCountries);
        const splitIdx = Math.ceil(shuffledCountries.length / 2);
        const semiFinal1Countries = shuffledCountries.slice(0, splitIdx);
        const semiFinal2Countries = shuffledCountries.slice(splitIdx);

        const semiFinal1 = generateVotingResults(semiFinal1Countries, null, genreBonuses, { isSemiFinal: true });
        const semiFinal2 = generateVotingResults(semiFinal2Countries, null, genreBonuses, { isSemiFinal: true });

        const qualifiersPerSemi = 10;
        const semiFinal1Qualifiers = getQualifiers(semiFinal1.results, qualifiersPerSemi);
        const semiFinal2Qualifiers = getQualifiers(semiFinal2.results, qualifiersPerSemi);

        const finalCountries = [...autoQualifiers, ...semiFinal1Qualifiers, ...semiFinal2Qualifiers];
        const allVotingCountries = [...countries];
        const finalResults = generateVotingResults(finalCountries, allVotingCountries, genreBonuses, { isSemiFinal: false });

        return { semiFinal1, semiFinal2, finalResults };
    }

    function computeManualContestResults(entries, votingMode = 'both') {
        const results = {};
        const points = [12, 10, 8, 7, 6, 5, 4, 3, 2, 1];
        const validSet = new Set(entries.map(e => e.country));

        entries.forEach(entry => {
            results[entry.country] = {
                name: entry.country,
                juryTotal: 0,
                teleTotal: 0,
                juryVotesGiven: {},
                teleVotesGiven: {},
                juryVotesReceived: {},
                teleVotesReceived: {},
                juryOdds: 100,
                teleOdds: 100,
                baseJuryOdds: 100,
                baseTeleOdds: 100,
                runningOrder: null,
                juryPlacement: 0,
                telePlacement: 0,
                isAQ: false,
                isCompeting: true,
                genre: entry.genre || 'Pop',
                scenography: entry.submitter ? `by ${entry.submitter}` : 'Fan Entry',
                songTitle: entry.songTitle || '',
                artistName: entry.artist || '',
                language: ''
            };
        });

        const votingOrder = utils.shuffleArray(entries.map(e => e.country));
        const hasJury = votingMode === 'both' || votingMode === 'jury';
        const hasTele = votingMode === 'both' || votingMode === 'tele';

        entries.forEach(voterEntry => {
            const voter = voterEntry.country;
            if (!voterEntry.hasVoted) return;

            if (hasJury && Array.isArray(voterEntry.jury)) {
                const seen = new Set();
                let slotIdx = 0;
                for (const target of voterEntry.jury) {
                    if (slotIdx >= points.length) break;
                    if (!target || target === voter || !validSet.has(target) || seen.has(target)) continue;
                    seen.add(target);
                    const pts = points[slotIdx++];
                    results[voter].juryVotesGiven[target] = pts;
                    results[target].juryVotesReceived[voter] = pts;
                    results[target].juryTotal += pts;
                }
            }

            if (hasTele && Array.isArray(voterEntry.tele)) {
                const seen = new Set();
                let slotIdx = 0;
                for (const target of voterEntry.tele) {
                    if (slotIdx >= points.length) break;
                    if (!target || target === voter || !validSet.has(target) || seen.has(target)) continue;
                    seen.add(target);
                    const pts = points[slotIdx++];
                    results[voter].teleVotesGiven[target] = pts;
                    results[target].teleVotesReceived[voter] = pts;
                    results[target].teleTotal += pts;
                }
            }
        });

        const competing = entries.map(e => e.country);
        if (hasTele) {
            const sortedTele = [...competing].sort((a, b) => {
                if (results[b].teleTotal !== results[a].teleTotal) {
                    return results[b].teleTotal - results[a].teleTotal;
                }
                return tiebreaker(results[a], results[b]);
            });
            sortedTele.forEach((country, idx) => {
                results[country].telePlacement = idx + 1;
            });
        }

        if (hasJury) {
            const sortedJury = [...competing].sort((a, b) => {
                if (results[b].juryTotal !== results[a].juryTotal) {
                    return results[b].juryTotal - results[a].juryTotal;
                }
                return tiebreaker(results[a], results[b]);
            });
            sortedJury.forEach((country, idx) => {
                results[country].juryPlacement = idx + 1;
            });
        }

        return { results, votingOrder };
    }

    ESC.voting = {
        calculateGenreBonus,
        generateVotingResults,
        runContest,
        getQualifiers,
        tiebreaker,
        computeManualContestResults
    };
})();
