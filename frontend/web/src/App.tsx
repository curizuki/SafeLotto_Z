import { ConnectButton } from '@rainbow-me/rainbowkit';
import '@rainbow-me/rainbowkit/styles.css';
import React, { useEffect, useState } from "react";
import { getContractReadOnly, getContractWithSigner } from "./components/useContract";
import "./App.css";
import { useAccount } from 'wagmi';
import { useFhevm, useEncrypt, useDecrypt } from '../fhevm-sdk/src';

interface LotteryData {
  id: string;
  name: string;
  encryptedNumbers: string;
  publicValue1: number;
  publicValue2: number;
  description: string;
  creator: string;
  timestamp: number;
  decryptedValue: number;
  isVerified: boolean;
}

interface LotteryStats {
  totalLotteries: number;
  verifiedLotteries: number;
  activeParticipants: number;
  totalPrizePool: number;
}

const App: React.FC = () => {
  const { address, isConnected } = useAccount();
  const [loading, setLoading] = useState(true);
  const [lotteries, setLotteries] = useState<LotteryData[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creatingLottery, setCreatingLottery] = useState(false);
  const [transactionStatus, setTransactionStatus] = useState<{ visible: boolean; status: "pending" | "success" | "error"; message: string; }>({ 
    visible: false, 
    status: "pending" as const, 
    message: "" 
  });
  const [newLotteryData, setNewLotteryData] = useState({ name: "", numbers: "", description: "" });
  const [selectedLottery, setSelectedLottery] = useState<LotteryData | null>(null);
  const [isDecrypting, setIsDecrypting] = useState(false);
  const [contractAddress, setContractAddress] = useState("");
  const [fhevmInitializing, setFhevmInitializing] = useState(false);
  const [userHistory, setUserHistory] = useState<any[]>([]);
  const [stats, setStats] = useState<LotteryStats>({
    totalLotteries: 0,
    verifiedLotteries: 0,
    activeParticipants: 0,
    totalPrizePool: 0
  });

  const { status, initialize, isInitialized } = useFhevm();
  const { encrypt, isEncrypting } = useEncrypt();
  const { verifyDecryption, isDecrypting: fheIsDecrypting } = useDecrypt();

  useEffect(() => {
    const initFhevmAfterConnection = async () => {
      if (!isConnected) return;
      if (isInitialized || fhevmInitializing) return;
      
      try {
        setFhevmInitializing(true);
        await initialize();
      } catch (error) {
        setTransactionStatus({ 
          visible: true, 
          status: "error", 
          message: "FHEVM initialization failed" 
        });
        setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      } finally {
        setFhevmInitializing(false);
      }
    };

    initFhevmAfterConnection();
  }, [isConnected, isInitialized, initialize, fhevmInitializing]);

  useEffect(() => {
    const loadDataAndContract = async () => {
      if (!isConnected) {
        setLoading(false);
        return;
      }
      
      try {
        await loadData();
        const contract = await getContractReadOnly();
        if (contract) setContractAddress(await contract.getAddress());
      } catch (error) {
        console.error('Failed to load data:', error);
      } finally {
        setLoading(false);
      }
    };

    loadDataAndContract();
  }, [isConnected]);

  const loadData = async () => {
    if (!isConnected) return;
    
    setIsRefreshing(true);
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;
      
      const businessIds = await contract.getAllBusinessIds();
      const lotteriesList: LotteryData[] = [];
      const participants = new Set<string>();
      let totalPrize = 0;

      for (const businessId of businessIds) {
        try {
          const businessData = await contract.getBusinessData(businessId);
          participants.add(businessData.creator);
          totalPrize += Number(businessData.publicValue1) || 0;
          
          lotteriesList.push({
            id: businessId,
            name: businessData.name,
            encryptedNumbers: businessId,
            publicValue1: Number(businessData.publicValue1) || 0,
            publicValue2: Number(businessData.publicValue2) || 0,
            description: businessData.description,
            creator: businessData.creator,
            timestamp: Number(businessData.timestamp),
            decryptedValue: Number(businessData.decryptedValue) || 0,
            isVerified: businessData.isVerified
          });
        } catch (e) {
          console.error('Error loading business data:', e);
        }
      }
      
      setLotteries(lotteriesList);
      setStats({
        totalLotteries: lotteriesList.length,
        verifiedLotteries: lotteriesList.filter(l => l.isVerified).length,
        activeParticipants: participants.size,
        totalPrizePool: totalPrize
      });

      if (address) {
        const userActions = lotteriesList.filter(l => l.creator.toLowerCase() === address.toLowerCase());
        setUserHistory(userActions);
      }
    } catch (e) {
      setTransactionStatus({ visible: true, status: "error", message: "Failed to load data" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { 
      setIsRefreshing(false); 
    }
  };

  const createLottery = async () => {
    if (!isConnected || !address) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return; 
    }
    
    setCreatingLottery(true);
    setTransactionStatus({ visible: true, status: "pending", message: "Creating lottery with FHE encryption..." });
    
    try {
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("Failed to get contract with signer");
      
      const lotteryNumber = parseInt(newLotteryData.numbers) || 0;
      const businessId = `lottery-${Date.now()}`;
      
      const encryptedResult = await encrypt(contractAddress, address, lotteryNumber);
      
      const tx = await contract.createBusinessData(
        businessId,
        newLotteryData.name,
        encryptedResult.encryptedData,
        encryptedResult.proof,
        Math.floor(Math.random() * 1000) + 1,
        0,
        newLotteryData.description
      );
      
      setTransactionStatus({ visible: true, status: "pending", message: "Waiting for transaction confirmation..." });
      await tx.wait();
      
      setTransactionStatus({ visible: true, status: "success", message: "Lottery created successfully!" });
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 2000);
      
      await loadData();
      setShowCreateModal(false);
      setNewLotteryData({ name: "", numbers: "", description: "" });
    } catch (e: any) {
      const errorMessage = e.message?.includes("user rejected transaction") 
        ? "Transaction rejected by user" 
        : "Submission failed: " + (e.message || "Unknown error");
      setTransactionStatus({ visible: true, status: "error", message: errorMessage });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { 
      setCreatingLottery(false); 
    }
  };

  const decryptData = async (businessId: string): Promise<number | null> => {
    if (!isConnected || !address) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return null; 
    }
    
    setIsDecrypting(true);
    try {
      const contractRead = await getContractReadOnly();
      if (!contractRead) return null;
      
      const businessData = await contractRead.getBusinessData(businessId);
      if (businessData.isVerified) {
        const storedValue = Number(businessData.decryptedValue) || 0;
        
        setTransactionStatus({ 
          visible: true, 
          status: "success", 
          message: "Lottery already verified on-chain" 
        });
        setTimeout(() => {
          setTransactionStatus({ visible: false, status: "pending", message: "" });
        }, 2000);
        
        return storedValue;
      }
      
      const contractWrite = await getContractWithSigner();
      if (!contractWrite) return null;
      
      const encryptedValueHandle = await contractRead.getEncryptedValue(businessId);
      
      const result = await verifyDecryption(
        [encryptedValueHandle],
        contractAddress,
        (abiEncodedClearValues: string, decryptionProof: string) => 
          contractWrite.verifyDecryption(businessId, abiEncodedClearValues, decryptionProof)
      );
      
      setTransactionStatus({ visible: true, status: "pending", message: "Verifying lottery result..." });
      
      const clearValue = result.decryptionResult.clearValues[encryptedValueHandle];
      
      await loadData();
      
      setTransactionStatus({ visible: true, status: "success", message: "Lottery result verified successfully!" });
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 2000);
      
      return Number(clearValue);
      
    } catch (e: any) { 
      if (e.message?.includes("Data already verified")) {
        setTransactionStatus({ 
          visible: true, 
          status: "success", 
          message: "Lottery is already verified on-chain" 
        });
        setTimeout(() => {
          setTransactionStatus({ visible: false, status: "pending", message: "" });
        }, 2000);
        
        await loadData();
        return null;
      }
      
      setTransactionStatus({ 
        visible: true, 
        status: "error", 
        message: "Decryption failed: " + (e.message || "Unknown error") 
      });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return null; 
    } finally { 
      setIsDecrypting(false); 
    }
  };

  const checkAvailability = async () => {
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;
      
      const isAvailable = await contract.isAvailable();
      setTransactionStatus({ 
        visible: true, 
        status: "success", 
        message: "Contract is available and ready!" 
      });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 2000);
    } catch (e) {
      setTransactionStatus({ visible: true, status: "error", message: "Availability check failed" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    }
  };

  const renderStats = () => {
    return (
      <div className="stats-grid">
        <div className="stat-card neon-purple">
          <div className="stat-icon">🎰</div>
          <div className="stat-content">
            <div className="stat-value">{stats.totalLotteries}</div>
            <div className="stat-label">Total Lotteries</div>
          </div>
        </div>
        
        <div className="stat-card neon-blue">
          <div className="stat-icon">✅</div>
          <div className="stat-content">
            <div className="stat-value">{stats.verifiedLotteries}</div>
            <div className="stat-label">Verified Results</div>
          </div>
        </div>
        
        <div className="stat-card neon-pink">
          <div className="stat-icon">👥</div>
          <div className="stat-content">
            <div className="stat-value">{stats.activeParticipants}</div>
            <div className="stat-label">Participants</div>
          </div>
        </div>
        
        <div className="stat-card neon-green">
          <div className="stat-icon">💰</div>
          <div className="stat-content">
            <div className="stat-value">{stats.totalPrizePool}</div>
            <div className="stat-label">Total Prize Pool</div>
          </div>
        </div>
      </div>
    );
  };

  const renderUserHistory = () => {
    if (!address) return null;
    
    return (
      <div className="history-panel">
        <h3>Your Lottery History</h3>
        <div className="history-list">
          {userHistory.length === 0 ? (
            <div className="no-history">No lottery participation history</div>
          ) : (
            userHistory.map((lottery, index) => (
              <div key={index} className="history-item">
                <div className="history-name">{lottery.name}</div>
                <div className="history-status">
                  {lottery.isVerified ? (
                    <span className="status-verified">Verified: {lottery.decryptedValue}</span>
                  ) : (
                    <span className="status-pending">Pending Verification</span>
                  )}
                </div>
                <div className="history-date">{new Date(lottery.timestamp * 1000).toLocaleDateString()}</div>
              </div>
            ))
          )}
        </div>
      </div>
    );
  };

  const renderFHEProcess = () => {
    return (
      <div className="fhe-process">
        <div className="process-step">
          <div className="step-number">1</div>
          <div className="step-content">
            <h4>Number Encryption</h4>
            <p>Your lottery numbers are encrypted using FHE before submission</p>
          </div>
        </div>
        
        <div className="process-arrow">→</div>
        
        <div className="process-step">
          <div className="step-number">2</div>
          <div className="step-content">
            <h4>Secure Storage</h4>
            <p>Encrypted data stored on-chain with homomorphic capabilities</p>
          </div>
        </div>
        
        <div className="process-arrow">→</div>
        
        <div className="process-step">
          <div className="step-number">3</div>
          <div className="step-content">
            <h4>Homomorphic Drawing</h4>
            <p>Lottery drawing occurs without decrypting participant numbers</p>
          </div>
        </div>
        
        <div className="process-arrow">→</div>
        
        <div className="process-step">
          <div className="step-number">4</div>
          <div className="step-content">
            <h4>Secure Verification</h4>
            <p>Results verified using zero-knowledge proofs</p>
          </div>
        </div>
      </div>
    );
  };

  if (!isConnected) {
    return (
      <div className="app-container">
        <header className="app-header">
          <div className="logo">
            <h1>SafeLotto_Z 🎰</h1>
            <p>FHE-Based Secure Lottery</p>
          </div>
          <div className="header-actions">
            <ConnectButton accountStatus="address" chainStatus="icon" showBalance={false}/>
          </div>
        </header>
        
        <div className="connection-prompt">
          <div className="connection-content">
            <div className="lottery-icon">🎰</div>
            <h2>Connect Your Wallet to Play</h2>
            <p>Experience fully encrypted, provably fair lottery with FHE technology</p>
            <div className="feature-grid">
              <div className="feature">
                <span className="feature-icon">🔐</span>
                <span>Encrypted Number Selection</span>
              </div>
              <div className="feature">
                <span className="feature-icon">⚡</span>
                <span>Homomorphic Drawing</span>
              </div>
              <div className="feature">
                <span className="feature-icon">🔍</span>
                <span>Transparent Verification</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!isInitialized || fhevmInitializing) {
    return (
      <div className="loading-screen">
        <div className="fhe-spinner"></div>
        <p>Initializing FHE Encryption System...</p>
        <p className="loading-note">Preparing secure lottery environment</p>
      </div>
    );
  }

  if (loading) return (
    <div className="loading-screen">
      <div className="fhe-spinner"></div>
      <p>Loading Secure Lottery...</p>
    </div>
  );

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="logo">
          <h1>SafeLotto_Z 🎰</h1>
          <p>FHE-Encrypted Secure Lottery</p>
        </div>
        
        <div className="header-actions">
          <button onClick={checkAvailability} className="check-btn">
            Check Availability
          </button>
          <button onClick={() => setShowCreateModal(true)} className="create-btn">
            + New Lottery
          </button>
          <ConnectButton accountStatus="address" chainStatus="icon" showBalance={false}/>
        </div>
      </header>
      
      <div className="main-content">
        <div className="stats-section">
          <h2>Lottery Statistics</h2>
          {renderStats()}
        </div>
        
        <div className="fhe-section">
          <div className="fhe-panel">
            <h3>FHE Lottery Process</h3>
            {renderFHEProcess()}
          </div>
        </div>
        
        <div className="content-grid">
          <div className="lottery-section">
            <div className="section-header">
              <h2>Active Lotteries</h2>
              <button onClick={loadData} className="refresh-btn" disabled={isRefreshing}>
                {isRefreshing ? "Refreshing..." : "Refresh"}
              </button>
            </div>
            
            <div className="lottery-list">
              {lotteries.length === 0 ? (
                <div className="no-lotteries">
                  <p>No active lotteries found</p>
                  <button onClick={() => setShowCreateModal(true)} className="create-btn">
                    Create First Lottery
                  </button>
                </div>
              ) : (
                lotteries.map((lottery, index) => (
                  <div 
                    key={index}
                    className={`lottery-item ${selectedLottery?.id === lottery.id ? "selected" : ""}`}
                    onClick={() => setSelectedLottery(lottery)}
                  >
                    <div className="lottery-header">
                      <div className="lottery-name">{lottery.name}</div>
                      <div className={`lottery-status ${lottery.isVerified ? "verified" : "pending"}`}>
                        {lottery.isVerified ? "✅ Verified" : "🔒 Encrypted"}
                      </div>
                    </div>
                    <div className="lottery-info">
                      <span>Prize: {lottery.publicValue1} tokens</span>
                      <span>Created: {new Date(lottery.timestamp * 1000).toLocaleDateString()}</span>
                    </div>
                    <div className="lottery-creator">
                      Creator: {lottery.creator.substring(0, 6)}...{lottery.creator.substring(38)}
                    </div>
                    {lottery.isVerified && (
                      <div className="lottery-result">
                        Winning Number: <strong>{lottery.decryptedValue}</strong>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
          
          <div className="sidebar">
            {renderUserHistory()}
            
            <div className="info-panel">
              <h3>About FHE Lottery</h3>
              <p>SafeLotto_Z uses Fully Homomorphic Encryption to ensure complete privacy and fairness in lottery operations.</p>
              <ul>
                <li>🔐 Numbers encrypted before submission</li>
                <li>⚡ Homomorphic drawing process</li>
                <li>🔍 Verifiable results</li>
                <li>🎯 Provably fair outcomes</li>
              </ul>
            </div>
          </div>
        </div>
      </div>
      
      {showCreateModal && (
        <CreateLotteryModal 
          onSubmit={createLottery}
          onClose={() => setShowCreateModal(false)}
          creating={creatingLottery}
          lotteryData={newLotteryData}
          setLotteryData={setNewLotteryData}
          isEncrypting={isEncrypting}
        />
      )}
      
      {selectedLottery && (
        <LotteryDetailModal
          lottery={selectedLottery}
          onClose={() => setSelectedLottery(null)}
          isDecrypting={isDecrypting || fheIsDecrypting}
          decryptData={() => decryptData(selectedLottery.id)}
        />
      )}
      
      {transactionStatus.visible && (
        <div className="transaction-modal">
          <div className="transaction-content">
            <div className={`transaction-icon ${transactionStatus.status}`}>
              {transactionStatus.status === "pending" && <div className="fhe-spinner"></div>}
              {transactionStatus.status === "success" && "✓"}
              {transactionStatus.status === "error" && "✗"}
            </div>
            <div className="transaction-message">{transactionStatus.message}</div>
          </div>
        </div>
      )}
    </div>
  );
};

const CreateLotteryModal: React.FC<{
  onSubmit: () => void;
  onClose: () => void;
  creating: boolean;
  lotteryData: any;
  setLotteryData: (data: any) => void;
  isEncrypting: boolean;
}> = ({ onSubmit, onClose, creating, lotteryData, setLotteryData, isEncrypting }) => {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    if (name === 'numbers') {
      const intValue = value.replace(/[^\d]/g, '');
      setLotteryData({ ...lotteryData, [name]: intValue });
    } else {
      setLotteryData({ ...lotteryData, [name]: value });
    }
  };

  return (
    <div className="modal-overlay">
      <div className="create-modal">
        <div className="modal-header">
          <h2>Create New Lottery</h2>
          <button onClick={onClose} className="close-modal">×</button>
        </div>
        
        <div className="modal-body">
          <div className="fhe-notice">
            <strong>FHE Encryption Active</strong>
            <p>Your lottery numbers will be encrypted using Zama FHE technology</p>
          </div>
          
          <div className="form-group">
            <label>Lottery Name *</label>
            <input
              type="text"
              name="name"
              value={lotteryData.name}
              onChange={handleChange}
              placeholder="Enter lottery name..."
            />
          </div>
          
          <div className="form-group">
            <label>Your Lucky Number (1-100) *</label>
            <input
              type="number"
              name="numbers"
              value={lotteryData.numbers}
              onChange={handleChange}
              placeholder="Enter your number..."
              min="1"
              max="100"
            />
            <div className="data-label">FHE Encrypted Integer</div>
          </div>
          
          <div className="form-group">
            <label>Description</label>
            <textarea
              name="description"
              value={lotteryData.description}
              onChange={handleChange}
              placeholder="Optional description..."
              rows={3}
            />
          </div>
        </div>
        
        <div className="modal-footer">
          <button onClick={onClose} className="cancel-btn">Cancel</button>
          <button
            onClick={onSubmit}
            disabled={creating || isEncrypting || !lotteryData.name || !lotteryData.numbers}
            className="submit-btn"
          >
            {creating || isEncrypting ? "Encrypting & Creating..." : "Create Lottery"}
          </button>
        </div>
      </div>
    </div>
  );
};

const LotteryDetailModal: React.FC<{
  lottery: LotteryData;
  onClose: () => void;
  isDecrypting: boolean;
  decryptData: () => Promise<number | null>;
}> = ({ lottery, onClose, isDecrypting, decryptData }) => {
  const handleDecrypt = async () => {
    await decryptData();
  };

  return (
    <div className="modal-overlay">
      <div className="detail-modal">
        <div className="modal-header">
          <h2>Lottery Details</h2>
          <button onClick={onClose} className="close-modal">×</button>
        </div>
        
        <div className="modal-body">
          <div className="lottery-info">
            <div className="info-row">
              <span>Name:</span>
              <strong>{lottery.name}</strong>
            </div>
            <div className="info-row">
              <span>Creator:</span>
              <strong>{lottery.creator.substring(0, 6)}...{lottery.creator.substring(38)}</strong>
            </div>
            <div className="info-row">
              <span>Created:</span>
              <strong>{new Date(lottery.timestamp * 1000).toLocaleString()}</strong>
            </div>
            <div className="info-row">
              <span>Prize Pool:</span>
              <strong>{lottery.publicValue1} tokens</strong>
            </div>
          </div>
          
          <div className="encryption-section">
            <h3>FHE Encryption Status</h3>
            <div className="status-display">
              <div className={`status-indicator ${lottery.isVerified ? "verified" : "encrypted"}`}>
                {lottery.isVerified ? "✅ Verified" : "🔐 Encrypted"}
              </div>
              <p>
                {lottery.isVerified 
                  ? "This lottery has been verified on-chain using FHE decryption proofs"
                  : "This lottery is currently encrypted and awaiting verification"
                }
              </p>
            </div>
            
            {!lottery.isVerified && (
              <button
                onClick={handleDecrypt}
                disabled={isDecrypting}
                className="decrypt-btn"
              >
                {isDecrypting ? "Verifying..." : "Verify Results"}
              </button>
            )}
          </div>
          
          {lottery.isVerified && (
            <div className="results-section">
              <h3>Lottery Results</h3>
              <div className="winning-number">
                <div className="winning-label">Winning Number</div>
                <div className="number-display">{lottery.decryptedValue}</div>
              </div>
              <div className="verification-info">
                <p>✅ This result has been verified on-chain using FHE technology</p>
              </div>
            </div>
          )}
        </div>
        
        <div className="modal-footer">
          <button onClick={onClose} className="close-btn">Close</button>
          {!lottery.isVerified && (
            <button
              onClick={handleDecrypt}
              disabled={isDecrypting}
              className="verify-btn"
            >
              {isDecrypting ? "Verifying..." : "Verify on-chain"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default App;

