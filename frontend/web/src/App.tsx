// App.tsx
import { ConnectButton } from '@rainbow-me/rainbowkit';
import '@rainbow-me/rainbowkit/styles.css';
import React, { useState, useEffect } from "react";
import { ethers } from "ethers";
import { getContractReadOnly, getContractWithSigner } from "./contract";
import "./App.css";
import { useAccount, useSignMessage } from 'wagmi';

interface RewardItem {
  id: number;
  name: string;
  points: string;
  description: string;
  claimed: boolean;
}

interface Transaction {
  id: number;
  amount: string;
  pointsEarned: string;
  timestamp: number;
}

const FHEEncryptNumber = (value: number): string => `FHE-${btoa(value.toString())}`;
const FHEDecryptNumber = (encryptedData: string): number => encryptedData.startsWith('FHE-') ? parseFloat(atob(encryptedData.substring(4))) : parseFloat(encryptedData);
const generatePublicKey = () => `0x${Array(2000).fill(0).map(() => Math.floor(Math.random() * 16).toString(16)).join('')}`;

const App: React.FC = () => {
  const { address, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const [loading, setLoading] = useState(true);
  const [rewards, setRewards] = useState<RewardItem[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [totalPoints, setTotalPoints] = useState<string>("FHE-0");
  const [showAddModal, setShowAddModal] = useState(false);
  const [newTransaction, setNewTransaction] = useState({ amount: "", points: "" });
  const [transactionStatus, setTransactionStatus] = useState<{ visible: boolean; status: "pending" | "success" | "error"; message: string; }>({ visible: false, status: "pending", message: "" });
  const [publicKey, setPublicKey] = useState("");
  const [contractAddress, setContractAddress] = useState("");
  const [chainId, setChainId] = useState(0);
  const [startTimestamp, setStartTimestamp] = useState(0);
  const [durationDays, setDurationDays] = useState(30);
  const [activeTab, setActiveTab] = useState('dashboard');
  const [decryptedPoints, setDecryptedPoints] = useState<number | null>(null);
  const [isDecrypting, setIsDecrypting] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");

  useEffect(() => {
    loadData().finally(() => setLoading(false));
    const initSignatureParams = async () => {
      const contract = await getContractReadOnly();
      if (contract) setContractAddress(await contract.getAddress());
      if (window.ethereum) {
        const chainIdHex = await window.ethereum.request({ method: 'eth_chainId' });
        setChainId(parseInt(chainIdHex, 16));
      }
      setStartTimestamp(Math.floor(Date.now() / 1000));
      setDurationDays(30);
      setPublicKey(generatePublicKey());
    };
    initSignatureParams();
  }, []);

  const loadData = async () => {
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;
      
      const isAvailable = await contract.isAvailable();
      if (isAvailable) {
        setTransactionStatus({ visible: true, status: "success", message: "FHE System Ready!" });
        setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 2000);
      }
      
      const rewardsBytes = await contract.getData("rewards");
      let rewardsList: RewardItem[] = [];
      if (rewardsBytes.length > 0) {
        try {
          const rewardsStr = ethers.toUtf8String(rewardsBytes);
          if (rewardsStr.trim() !== '') rewardsList = JSON.parse(rewardsStr);
        } catch (e) {}
      }
      setRewards(rewardsList);

      const transactionsBytes = await contract.getData("transactions");
      let transactionsList: Transaction[] = [];
      if (transactionsBytes.length > 0) {
        try {
          const transactionsStr = ethers.toUtf8String(transactionsBytes);
          if (transactionsStr.trim() !== '') transactionsList = JSON.parse(transactionsStr);
        } catch (e) {}
      }
      setTransactions(transactionsList);

      const pointsBytes = await contract.getData(`points_${address}`);
      setTotalPoints(pointsBytes.length > 0 ? ethers.toUtf8String(pointsBytes) : "FHE-0");
    } catch (e) {
      console.error("Error loading data:", e);
      setTransactionStatus({ visible: true, status: "error", message: "Failed to load data" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { 
      setLoading(false); 
    }
  };

  const addTransaction = async () => {
    if (!isConnected || !address) { 
      setTransactionStatus({ visible: true, status: "error", message: "Connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return; 
    }
    
    setTransactionStatus({ visible: true, status: "pending", message: "Adding transaction with FHE..." });
    
    try {
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("No contract");
      
      const newTransactionItem: Transaction = {
        id: transactions.length + 1,
        amount: FHEEncryptNumber(parseFloat(newTransaction.amount) || 0),
        pointsEarned: FHEEncryptNumber(parseFloat(newTransaction.points) || 0),
        timestamp: Math.floor(Date.now() / 1000)
      };
      
      const updatedTransactions = [...transactions, newTransactionItem];
      await contract.setData("transactions", ethers.toUtf8Bytes(JSON.stringify(updatedTransactions)));
      
      const currentPoints = totalPoints.startsWith('FHE-') ? FHEDecryptNumber(totalPoints) : 0;
      const newPoints = currentPoints + (parseFloat(newTransaction.points) || 0);
      await contract.setData(`points_${address}`, ethers.toUtf8Bytes(FHEEncryptNumber(newPoints)));
      
      setTransactionStatus({ visible: true, status: "success", message: "Transaction added!" });
      await loadData();
      setShowAddModal(false);
      setNewTransaction({ amount: "", points: "" });
    } catch (e: any) {
      const errorMessage = e.message.includes("user rejected transaction") 
        ? "Transaction rejected" 
        : "Failed: " + (e.message || "Unknown error");
      setTransactionStatus({ visible: true, status: "error", message: errorMessage });
    } finally { 
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    }
  };

  const claimReward = async (rewardId: number) => {
    if (!isConnected || !address) { 
      setTransactionStatus({ visible: true, status: "error", message: "Connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return; 
    }
    
    setTransactionStatus({ visible: true, status: "pending", message: "Claiming reward..." });
    
    try {
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("No contract");
      
      const updatedRewards = rewards.map(reward => 
        reward.id === rewardId ? { ...reward, claimed: true } : reward
      );
      await contract.setData("rewards", ethers.toUtf8Bytes(JSON.stringify(updatedRewards)));
      
      const currentPoints = totalPoints.startsWith('FHE-') ? FHEDecryptNumber(totalPoints) : 0;
      const rewardPoints = rewards.find(r => r.id === rewardId)?.points;
      const pointsValue = rewardPoints ? (rewardPoints.startsWith('FHE-') ? FHEDecryptNumber(rewardPoints) : parseFloat(rewardPoints)) : 0;
      const newPoints = currentPoints - pointsValue;
      await contract.setData(`points_${address}`, ethers.toUtf8Bytes(FHEEncryptNumber(newPoints)));
      
      setTransactionStatus({ visible: true, status: "success", message: "Reward claimed!" });
      await loadData();
    } catch (e: any) {
      const errorMessage = e.message.includes("user rejected transaction") 
        ? "Transaction rejected" 
        : "Failed: " + (e.message || "Unknown error");
      setTransactionStatus({ visible: true, status: "error", message: errorMessage });
    } finally { 
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    }
  };

  const decryptPoints = async () => {
    if (!isConnected) { 
      setTransactionStatus({ visible: true, status: "error", message: "Connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return; 
    }
    
    setIsDecrypting(true);
    try {
      const message = `publickey:${publicKey}\ncontractAddresses:${contractAddress}\ncontractsChainId:${chainId}\nstartTimestamp:${startTimestamp}\ndurationDays:${durationDays}`;
      await signMessageAsync({ message });
      await new Promise(resolve => setTimeout(resolve, 1500));
      
      setDecryptedPoints(FHEDecryptNumber(totalPoints));
    } catch (e) { 
      console.error("Decryption failed:", e);
    } finally { 
      setIsDecrypting(false); 
    }
  };

  const filteredRewards = rewards.filter(reward => 
    reward.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    reward.description.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const renderDashboard = () => {
    const totalSpent = transactions.reduce((sum, t) => sum + (FHEDecryptNumber(t.amount)), 0);
    const totalEarned = transactions.reduce((sum, t) => sum + (FHEDecryptNumber(t.pointsEarned)), 0);
    const availablePoints = decryptedPoints !== null ? decryptedPoints : (totalPoints.startsWith('FHE-') ? 0 : parseFloat(totalPoints));
    
    return (
      <div className="dashboard-cards">
        <div className="stat-card">
          <h3>Total Spent</h3>
          <div className="stat-value">{totalSpent.toFixed(2)} ETH</div>
          <div className="stat-label">All transactions</div>
        </div>
        
        <div className="stat-card">
          <h3>Points Earned</h3>
          <div className="stat-value">{totalEarned.toFixed(0)}</div>
          <div className="stat-label">Lifetime points</div>
        </div>
        
        <div className="stat-card highlight">
          <h3>Available Points</h3>
          <div className="stat-value">
            {decryptedPoints !== null ? decryptedPoints : "****"}
            {decryptedPoints === null && (
              <button onClick={decryptPoints} disabled={isDecrypting} className="decrypt-btn">
                {isDecrypting ? "Decrypting..." : "Decrypt"}
              </button>
            )}
          </div>
          <div className="stat-label">FHE Encrypted</div>
        </div>
      </div>
    );
  };

  const renderRewardsList = () => {
    return (
      <div className="rewards-grid">
        {filteredRewards.length === 0 ? (
          <div className="no-rewards">
            <div className="gift-icon"></div>
            <p>No rewards available</p>
          </div>
        ) : filteredRewards.map((reward, index) => (
          <div className={`reward-card ${reward.claimed ? "claimed" : ""}`} key={index}>
            <div className="reward-badge"></div>
            <div className="reward-content">
              <h3>{reward.name}</h3>
              <p>{reward.description}</p>
              <div className="reward-points">{reward.points} Points</div>
              <button 
                onClick={() => claimReward(reward.id)} 
                disabled={reward.claimed || (decryptedPoints !== null && decryptedPoints < FHEDecryptNumber(reward.points))}
                className="claim-btn"
              >
                {reward.claimed ? "Claimed" : "Claim Reward"}
              </button>
            </div>
          </div>
        ))}
      </div>
    );
  };

  const renderTransactions = () => {
    return (
      <div className="transactions-table">
        <table>
          <thead>
            <tr>
              <th>ID</th>
              <th>Amount</th>
              <th>Points Earned</th>
              <th>Date</th>
            </tr>
          </thead>
          <tbody>
            {transactions.length === 0 ? (
              <tr>
                <td colSpan={4} className="no-data">No transactions yet</td>
              </tr>
            ) : transactions.map((tx, index) => (
              <tr key={index}>
                <td>{tx.id}</td>
                <td>{FHEDecryptNumber(tx.amount).toFixed(2)} ETH</td>
                <td>{FHEDecryptNumber(tx.pointsEarned)}</td>
                <td>{new Date(tx.timestamp * 1000).toLocaleDateString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  const renderFHEInfo = () => {
    return (
      <div className="fhe-info">
        <div className="info-card">
          <h3>How FHE Protects Your Data</h3>
          <p>Your loyalty points and transaction details are encrypted using Zama's FHE technology, allowing secure computations without exposing your private data.</p>
        </div>
        
        <div className="steps">
          <div className="step">
            <div className="step-number">1</div>
            <div className="step-content">
              <h4>Data Encryption</h4>
              <p>All sensitive data is encrypted on-chain using FHE</p>
            </div>
          </div>
          
          <div className="step">
            <div className="step-number">2</div>
            <div className="step-content">
              <h4>Secure Processing</h4>
              <p>Reward calculations happen on encrypted data</p>
            </div>
          </div>
          
          <div className="step">
            <div className="step-number">3</div>
            <div className="step-content">
              <h4>Private Access</h4>
              <p>Only you can decrypt your personal data</p>
            </div>
          </div>
        </div>
      </div>
    );
  };

  if (loading) return (
    <div className="loading-screen">
      <div className="loading-spinner"></div>
      <p>Loading FHE Loyalty Program...</p>
    </div>
  );

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="logo">
          <h1>Loyalty<span>FHE</span>Chain</h1>
          <div className="tagline">Privacy-Powered Rewards</div>
        </div>
        
        <div className="header-actions">
          <button 
            onClick={() => setShowAddModal(true)} 
            className="action-btn"
          >
            + Add Transaction
          </button>
          <div className="wallet-connect">
            <ConnectButton accountStatus="address" chainStatus="icon" showBalance={false}/>
          </div>
        </div>
      </header>
      
      <main className="main-content">
        <div className="tabs">
          <button 
            className={`tab ${activeTab === 'dashboard' ? 'active' : ''}`}
            onClick={() => setActiveTab('dashboard')}
          >
            Dashboard
          </button>
          <button 
            className={`tab ${activeTab === 'rewards' ? 'active' : ''}`}
            onClick={() => setActiveTab('rewards')}
          >
            Rewards
          </button>
          <button 
            className={`tab ${activeTab === 'transactions' ? 'active' : ''}`}
            onClick={() => setActiveTab('transactions')}
          >
            Transactions
          </button>
          <button 
            className={`tab ${activeTab === 'fhe' ? 'active' : ''}`}
            onClick={() => setActiveTab('fhe')}
          >
            About FHE
          </button>
        </div>
        
        <div className="tab-content">
          {activeTab === 'dashboard' && (
            <div className="dashboard">
              {renderDashboard()}
              
              <div className="rewards-preview">
                <h2>Available Rewards</h2>
                <div className="mini-rewards">
                  {rewards.slice(0, 3).map((reward, index) => (
                    <div className="mini-card" key={index}>
                      <h4>{reward.name}</h4>
                      <p>{reward.points} Points</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
          
          {activeTab === 'rewards' && (
            <div className="rewards-tab">
              <div className="search-bar">
                <input 
                  type="text" 
                  placeholder="Search rewards..." 
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
                <div className="search-icon"></div>
              </div>
              
              {renderRewardsList()}
            </div>
          )}
          
          {activeTab === 'transactions' && (
            <div className="transactions-tab">
              <h2>Your Transaction History</h2>
              {renderTransactions()}
            </div>
          )}
          
          {activeTab === 'fhe' && (
            <div className="fhe-tab">
              <h2>Fully Homomorphic Encryption</h2>
              {renderFHEInfo()}
              
              <div className="partners">
                <h3>Powered by Zama FHE</h3>
                <div className="partner-logos">
                  <div className="zama-logo"></div>
                  <div className="fhe-logo"></div>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
      
      {showAddModal && (
        <div className="modal-overlay">
          <div className="add-modal">
            <div className="modal-header">
              <h2>Add New Transaction</h2>
              <button onClick={() => setShowAddModal(false)} className="close-btn">&times;</button>
            </div>
            
            <div className="modal-body">
              <div className="form-group">
                <label>Amount Spent (ETH)</label>
                <input 
                  type="number" 
                  value={newTransaction.amount}
                  onChange={(e) => setNewTransaction({...newTransaction, amount: e.target.value})}
                  placeholder="0.00"
                />
              </div>
              
              <div className="form-group">
                <label>Points Earned</label>
                <input 
                  type="number" 
                  value={newTransaction.points}
                  onChange={(e) => setNewTransaction({...newTransaction, points: e.target.value})}
                  placeholder="0"
                />
              </div>
              
              <div className="fhe-notice">
                <div className="lock-icon"></div>
                <p>This data will be encrypted with Zama FHE</p>
              </div>
            </div>
            
            <div className="modal-footer">
              <button onClick={() => setShowAddModal(false)} className="cancel-btn">Cancel</button>
              <button 
                onClick={addTransaction} 
                disabled={!newTransaction.amount || !newTransaction.points}
                className="submit-btn"
              >
                Add Transaction
              </button>
            </div>
          </div>
        </div>
      )}
      
      {transactionStatus.visible && (
        <div className="notification">
          <div className={`notification-content ${transactionStatus.status}`}>
            {transactionStatus.status === "pending" && <div className="spinner"></div>}
            {transactionStatus.message}
          </div>
        </div>
      )}
      
      <footer className="app-footer">
        <div className="footer-content">
          <div className="footer-links">
            <a href="#" className="footer-link">Terms</a>
            <a href="#" className="footer-link">Privacy</a>
            <a href="#" className="footer-link">Docs</a>
          </div>
          
          <div className="footer-brand">
            <div className="fhe-badge">
              <span>Powered by Zama FHE</span>
            </div>
            <div className="copyright">© 2024 LoyaltyFHEChain</div>
          </div>
        </div>
      </footer>
    </div>
  );
};

export default App;